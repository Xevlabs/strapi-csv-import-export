import { errors, traverse } from '@strapi/utils';
import { isEmpty, merge } from 'lodash/fp';
import qs from 'qs';

import { ObjectBuilder } from '../../../libs/objects.js';
import { CustomSlugToSlug } from '../../config/constants.js';
import { createAuthorizationChecker, isExportAuthorized } from '../../utils/authorization.js';
import { convertToCsv } from './converters.js';

const dataFormats = {
  CSV: 'csv'
};

const dataConverterConfigs = {
  [dataFormats.CSV]: {
    convertEntries: convertToCsv,
  }
};

/**
 * Export data.
 * @param {Object} options
 * @param {string} options.slug
 * @param {("csv"|"json")} options.exportFormat
 * @param {string} options.search
 * @param {boolean} options.applySearch
 * @param {boolean} options.relationsAsId
 * @param {number} options.deepness
 * @param {Object} [options.auth] - Auth of a content-API caller, to restrict the export to what it can read.
 * @returns {Promise<string>}
 */
const exportData = async ({ slug, search, applySearch, exportFormat, relationsAsId, deepness = 5, auth }) => {
  const canExport = await createAuthorizationChecker('export', auth);
  if (!canExport(slug)) {
    throw new errors.ForbiddenError(`Export of ${slug} is not authorized.`);
  }

  const slugToProcess = CustomSlugToSlug[slug] || slug;
  const queryBuilder = new ObjectBuilder();

  queryBuilder.extend(getPopulateFromSchema(slugToProcess, deepness, canExport));
  if (applySearch) {
    queryBuilder.extend(await buildFilterQuery(slugToProcess, search, canExport));
  }
  if (auth) {
    // The document service defaults to drafts, which the content API never returns.
    queryBuilder.extend({ status: 'published' });
  }
  const query = queryBuilder.get();

  let entries = await strapi.documents(slugToProcess).findMany(query);
  if (auth) {
    // Strip private attributes. `auth` is not passed on: it would also remove the id-only relations.
    entries = await strapi.contentAPI.sanitize.output(entries, strapi.getModel(slugToProcess));
  }

  const data = convertData(entries, {
    slug: slugToProcess,
    dataFormat: exportFormat,
    relationsAsId,
  });

  return data;
};

const buildFilterQuery = async (slug, search, canExport) => {
  let { filters, sort: sortRaw } = qs.parse(search);

  const [attr, value] = typeof sortRaw === 'string' ? sortRaw.split(':') : [];
  let sort = {};
  if (attr && value) {
    sort[attr] = value.toLowerCase();
  }

  // `search` is user input: refuse private/password fields and anything reaching into a collection that is not exportable.
  // Refused rather than dropped, so that an export never silently returns more than the filtered list.
  const schema = strapi.getModel(slug);
  const traverseOptions = { schema, getModel: (uid) => strapi.getModel(uid) };
  const throwOnUnauthorizedRelation = ({ key, attribute }) => {
    if (attribute?.type === 'relation' && !canExport(attribute.target)) {
      throw new errors.ValidationError(`Filtering or sorting on ${key} is not allowed: ${attribute.target} is not exportable.`);
    }
  };
  if (filters) {
    await strapi.contentAPI.validate.filters(filters, schema);
    await traverse.traverseQueryFilters(throwOnUnauthorizedRelation, traverseOptions, filters);
  }
  await strapi.contentAPI.validate.sort(sort, schema);
  await traverse.traverseQuerySort(throwOnUnauthorizedRelation, traverseOptions, sort);

  return {
    filters,
    sort,
  };
};

/**
 *
 * @param {Array<Object>} entries
 * @param {Object} options
 * @param {string} options.slug
 * @param {string} options.dataFormat
 * @param {boolean} options.relationsAsId
 * @returns {string}
 */
const convertData = (entries, options) => {
  const converter = getConverter(options.dataFormat);

  const convertedData = converter.convertEntries(entries, options);

  return convertedData;
};

const getConverter = (dataFormat) => {
  const converter = dataConverterConfigs[dataFormat];

  if (!converter) {
    throw new Error(`Data format ${dataFormat} is not supported.`);
  }

  return converter;
};

const getPopulateFromSchema = (slug, deepness = 5, canExport = isExportAuthorized) => {
  if (slug === 'admin::user') {
    return undefined;
  }

  if (deepness <= 1) {
    return true;
  }

  const populate = {};
  const model = strapi.getModel(slug);
  for (const [attributeName, attribute] of Object.entries(getModelPopulationAttributes(model))) {
    if (!attribute) {
      continue;
    }

    if (attribute.type === 'component') {
      populate[attributeName] = getPopulateFromSchema(attribute.component, deepness - 1, canExport);
    } else if (attribute.type === 'dynamiczone') {
      const dynamicPopulate = attribute.components.reduce((zonePopulate, component) => {
        const compPopulate = getPopulateFromSchema(component, deepness - 1, canExport);
        return compPopulate === true ? zonePopulate : merge(zonePopulate, compPopulate);
      }, {});
      populate[attributeName] = isEmpty(dynamicPopulate) ? true : dynamicPopulate;
    } else if (attribute.type === 'relation') {
      const relationPopulate = getRelationPopulate(attribute, deepness, canExport);
      if (relationPopulate) {
        populate[attributeName] = relationPopulate;
      }
    } else if (attribute.type === 'media') {
      populate[attributeName] = true;
    }
  }

  return isEmpty(populate) ? true : { populate };
};

const getRelationPopulate = (attribute, deepness, canExport) => {
  // Polymorphic relations can point to any collection: never populate them.
  if (!attribute.target) {
    return undefined;
  }

  if (attribute.target !== 'admin::user' && !canExport(attribute.target)) {
    // Target not exportable: only expose the id, so that the relation can still be linked on import.
    return { fields: ['id'] };
  }

  return getPopulateFromSchema(attribute.target, deepness - 1, canExport);
};

const getModelPopulationAttributes = (model) => {
  if (model.uid === 'plugin::upload.file') {
    const { related, ...attributes } = model.attributes;
    return attributes;
  }

  return model.attributes;
};

export {
  dataFormats as formats,
  exportData,
  getPopulateFromSchema,
};
