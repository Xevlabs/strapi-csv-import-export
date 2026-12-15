import { errors } from '@strapi/utils';
import { isArraySafe, toArray } from '../../../libs/arrays.js';
import { ObjectBuilder, isObjectSafe } from '../../../libs/objects.js';
import { CustomSlugs } from '../../config/constants.js';
import { getModelAttributes, getModel } from '../../utils/models.js';
import { createAuthorizationChecker } from '../../utils/authorization.js';
import { findOrImportFile } from './utils/file.js';
import { parseInputData } from './parsers.js';

/**
 * @typedef {Object} ImportDataRes
 * @property {Array<ImportDataFailures>} failures
 */
/**
 * Represents failed imports.
 * @typedef {Object} ImportDataFailures
 * @property {Error} error - Error raised.
 * @property {Object} data - Data for which import failed.
 */
/**
 * Import data.
 * @param {Array<Object>} dataRaw - Data to import.
 * @param {Object} options
 * @param {string} options.slug - Slug of the model to import.
 * @param {("csv" | "json")} options.format - Format of the imported data.
 * @param {Object} options.user - User importing the data.
 * @param {Object} options.idField - Field used as unique identifier.
 * @param {Object} [options.auth] - Auth of a content-API caller, to also require its own permissions on the collections.
 * @returns {Promise<ImportDataRes>}
 */
const importData = async (dataRaw, { slug, format, user, idField, auth }) => {
  const canImport = await createAuthorizationChecker('import', auth);
  if (!canImport(slug)) {
    throw new errors.ForbiddenError(`Import into ${slug} is not authorized.`);
  }

  let data = await parseInputData(format, dataRaw, { slug });
  data = toArray(data);
  let res;
  if (slug === CustomSlugs.MEDIA) {
    res = await importMedia(data, { user });
  } else {
    res = await importOtherSlug(data, { slug, user, idField, canImport });
  }

  return res;
};

const importMedia = async (fileData, { user }) => {
  const processed = [];
  for (let fileDatum of fileData) {
    let res;
    try {
      await findOrImportFile(fileDatum, user, { allowedFileTypes: ['any'], allowImport: true });
      res = { success: true };
    } catch (err) {
      strapi.log.error(err);
      res = { success: false, error: err.message, args: [fileDatum] };
    }
    processed.push(res);
  }

  const failures = processed.filter((p) => !p.success).map((f) => ({ error: f.error, data: f.args[0] }));

  return {
    failures,
  };
};

const importOtherSlug = async (data, { slug, user, idField, canImport }) => {
  const processed = [];
  for (let datum of data) {
    let res;
    try {
      // Validate the whole row first, so that a refused row does not leave partial writes.
      await assertNestedImportAuthorized(slug, datum, { user, canImport });
      await updateOrCreate(user, slug, datum, idField, canImport);
      res = { success: true };
    } catch (err) {
      strapi.log.error(err);
      res = { success: false, error: err.message, args: [datum] };
    }
    processed.push(res);
  }

  const failures = processed.filter((p) => !p.success).map((f) => ({ error: f.error, data: f.args[0] }));

  return {
    failures,
  };
};

/**
 * Check that the nested data of an entry only targets what the import is allowed to write.
 * @param {string} slug - Slug of the model.
 * @param {Object} data - Data to update/create entries from.
 * @param {Object} options
 * @param {Object} options.user - User importing the data.
 * @param {Function} options.canImport - Tells whether a slug can be imported.
 */
const assertNestedImportAuthorized = async (slug, data, options) => {
  const { user, canImport } = options;
  const relationAttributes = getModelAttributes(slug, { filterType: ['component', 'dynamiczone', 'media', 'relation'] });
  for (const attribute of relationAttributes) {
    const relData = data[attribute.name];
    if (relData == null || ['createdBy', 'updatedBy'].includes(attribute.name)) {
      continue;
    }

    for (const relDatum of toArray(relData)) {
      if (attribute.type === 'dynamiczone') {
        if (!isDynamicZoneComponentAllowed(attribute, relDatum)) {
          throw new Error(`Component ${relDatum?.__component} is not allowed in dynamic zone ${attribute.name}.`);
        }
        await assertNestedImportAuthorized(relDatum.__component, relDatum, options);
      } else if (attribute.type === 'media') {
        if (!canImport(CustomSlugs.MEDIA)) {
          // Throws if the file is not already in the media library.
          await findOrImportFile(relDatum, user, { allowedFileTypes: attribute.allowedTypes ?? ['any'], allowImport: false });
        }
      } else if (!isObjectSafe(relDatum)) {
        continue;
      } else if (attribute.type === 'component') {
        await assertNestedImportAuthorized(attribute.component, relDatum, options);
      } else if (canImport(attribute.target)) {
        await assertNestedImportAuthorized(attribute.target, relDatum, options);
      } else if (toRelationId(relDatum.id) == null) {
        throw new Error(`Import into relation target ${attribute.target} is not authorized, and no valid id was given to link an existing entry.`);
      }
    }
  }
};

const isDynamicZoneComponentAllowed = (attribute, componentDatum) => {
  return isObjectSafe(componentDatum) && attribute.components.includes(componentDatum.__component);
};

/**
 * Read the id used to link an existing entry: a positive integer, possibly given as a string.
 * @returns {number | null}
 */
const toRelationId = (id) => {
  const parsed = typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : id;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

/**
 * Update or create entries for a given model.
 * @param {Object} user - User importing the data.
 * @param {string} slug - Slug of the model.
 * @param {Object} data - Data to update/create entries from.
 * @param {string} idField - Field used as unique identifier.
 * @param {Function} canImport - Tells whether a slug can be imported.
 * @returns Updated/created entry.
 */
const updateOrCreate = async (user, slug, data, idField = 'id', canImport) => {
  const relationAttributes = getModelAttributes(slug, { filterType: ['component', 'dynamiczone', 'media', 'relation'] });
  for (let attribute of relationAttributes) {
    data[attribute.name] = await updateOrCreateRelation(user, attribute, data[attribute.name], canImport);
  }

  let entry;
  const model = getModel(slug);
  if (model.kind === 'singleType') {
    entry = await updateOrCreateSingleType(user, slug, data, idField);
  } else {
    entry = await updateOrCreateCollectionType(user, slug, data, idField);
  }
  return entry;
};

const updateOrCreateCollectionType = async (user, slug, data, idField) => {
  const whereBuilder = new ObjectBuilder();
  if (data[idField]) {
    whereBuilder.extend({ [idField]: data[idField] });
  }
  const where = whereBuilder.get();

  // Prevent strapi from throwing a unique constraint error on id field.
  if (idField !== 'id') {
    delete data.id;
  }

  let entry;
  if (!where[idField]) {
    entry = await strapi.db.query(slug).create({ data });
  } else {
    entry = await strapi.db.query(slug).update({ where, data });

    if (!entry) {
      entry = await strapi.db.query(slug).create({ data });
    }
  }

  return entry;
};

const updateOrCreateSingleType = async (user, slug, data, idField) => {
  delete data.id;

  let [entry] = await strapi.db.query(slug).findMany();
  if (!entry) {
    entry = await strapi.db.query(slug).create({ data });
  } else {
    entry = await strapi.db.query(slug).update({ where: { id: entry.id }, data });
  }

  return entry;
};

/**
 * Update or create a relation.
 * @param {Object} user
 * @param {Attribute} rel
 * @param {number | Object | Array<Object>} relData
 * @param {Function} canImport - Tells whether a slug can be imported.
 */
const updateOrCreateRelation = async (user, rel, relData, canImport) => {
  if (relData == null) {
    return null;
  }

  if (['createdBy', 'updatedBy'].includes(rel.name)) {
    return user.id;
  } else if (rel.type === 'dynamiczone') {
    const components = [];
    for (const componentDatum of toArray(relData)) {
      // `__component` comes from the imported data: never use it as a slug unless the dynamic zone declares it.
      if (!isDynamicZoneComponentAllowed(rel, componentDatum)) {
        throw new Error(`Component ${componentDatum?.__component} is not allowed in dynamic zone ${rel.name}.`);
      }
      let component = await updateOrCreate(user, componentDatum.__component, componentDatum, 'id', canImport);
      component = { ...component, __component: componentDatum.__component };
      components.push(component);
    }
    return components;
  } else if (rel.type === 'component') {
    relData = toArray(relData);
    relData = rel.repeatable ? relData : relData.slice(0, 1);
    const entryIds = [];
    for (const relDatum of relData) {
      if (typeof relDatum === 'number') {
        entryIds.push(relDatum);
      } else if (isObjectSafe(relDatum)) {
        const entry = await updateOrCreate(user, rel.component, relDatum, 'id', canImport);
        if (entry?.id) {
          entryIds.push(entry.id);
        }
      }
    }
    return rel.repeatable ? entryIds : entryIds?.[0] || null;
  } else if (rel.type === 'media') {
    relData = toArray(relData);
    relData = rel.multiple ? relData : relData.slice(0, 1);
    const entryIds = [];
    for (const relDatum of relData) {
      // Without the media import authorization, only existing files are linked: no url is fetched.
      const media = await findOrImportFile(relDatum, user, {
        allowedFileTypes: rel.allowedTypes ?? ['any'],
        allowImport: canImport(CustomSlugs.MEDIA),
      });
      if (media?.id) {
        entryIds.push(media.id);
      }
    }
    return rel.multiple ? entryIds : entryIds?.[0] || null;
  } else if (rel.type === 'relation') {
    const isMultiple = isArraySafe(relData);
    relData = toArray(relData);
    const entryIds = [];
    for (const relDatum of relData) {
      if (typeof relDatum === 'number') {
        entryIds.push(relDatum);
      } else if (isObjectSafe(relDatum)) {
        if (!canImport(rel.target)) {
          // Target not importable: only link the existing entry.
          const relationId = toRelationId(relDatum.id);
          if (relationId == null) {
            throw new Error(`Import into relation target ${rel.target} is not authorized, and no valid id was given to link an existing entry.`);
          }
          entryIds.push(relationId);
          continue;
        }
        const entry = await updateOrCreate(user, rel.target, relDatum, 'id', canImport);
        if (entry?.id) {
          entryIds.push(entry.id);
        }
      }
    }
    return isMultiple ? entryIds : entryIds?.[0] || null;
  }

  throw new Error(`Could not update or create relation of type ${rel.type}.`);
};

export {
  importData,
};