import { isCustomSlug } from '../config/constants.js';
import { getModel } from './models.js';
import pluginId from './pluginId.js';

// Never importable/exportable, even when listed in the plugin config.
const FORBIDDEN_SLUG_PREFIXES = ['admin::', 'strapi::'];

const CONFIG_KEYS = {
  import: 'authorizedImports',
  export: 'authorizedExports',
};

const UPLOAD_SCOPES = {
  import: ['plugin::upload.content-api.upload'],
  export: ['plugin::upload.content-api.find'],
};

/**
 * Check a slug against one of the plugin's allow-lists.
 * @param {string} slug
 * @param {("authorizedImports"|"authorizedExports")} configKey
 * @returns {boolean}
 */
const isSlugAuthorized = (slug, configKey) => {
  if (typeof slug !== 'string' || FORBIDDEN_SLUG_PREFIXES.some((prefix) => slug.startsWith(prefix))) {
    return false;
  }

  const authorizedSlugs = strapi.config.get(`plugin::${pluginId}`)?.[configKey];
  return Array.isArray(authorizedSlugs) && authorizedSlugs.includes(slug);
};

const isImportAuthorized = (slug) => isSlugAuthorized(slug, CONFIG_KEYS.import);

const isExportAuthorized = (slug) => isSlugAuthorized(slug, CONFIG_KEYS.export);

/**
 * Content-API scopes a caller needs on a collection to import into it / export it.
 * @param {string} slug
 * @param {("import"|"export")} operation
 * @returns {Array<string>}
 */
const getCollectionScopes = (slug, operation) => {
  if (isCustomSlug(slug)) {
    return UPLOAD_SCOPES[operation];
  }
  if (operation === 'export') {
    return [`${slug}.find`];
  }
  if (getModel(slug)?.kind === 'singleType') {
    return [`${slug}.update`];
  }
  return [`${slug}.create`, `${slug}.update`];
};

const hasScopes = async (auth, scope) => {
  try {
    await strapi.get('auth').verify(auth, { scope });
    return true;
  } catch (err) {
    return false;
  }
};

/**
 * Build the function telling whether a slug can be imported / exported.
 * @param {("import"|"export")} operation
 * @param {Object} [auth] - Auth of a content-API caller (`ctx.state.auth`). When given, the caller's own permissions on the collection are required on top of the allow-list.
 * @returns {Promise<(slug: string) => boolean>}
 */
const createAuthorizationChecker = async (operation, auth) => {
  const configKey = CONFIG_KEYS[operation];
  if (!auth) {
    return (slug) => isSlugAuthorized(slug, configKey);
  }

  const allowedSlugs = new Set();
  for (const slug of strapi.config.get(`plugin::${pluginId}`)?.[configKey] ?? []) {
    if (isSlugAuthorized(slug, configKey) && (await hasScopes(auth, getCollectionScopes(slug, operation)))) {
      allowedSlugs.add(slug);
    }
  }
  return (slug) => allowedSlugs.has(slug);
};

export { isImportAuthorized, isExportAuthorized, createAuthorizationChecker };
