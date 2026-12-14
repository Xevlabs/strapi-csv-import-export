import pluginId from './pluginId.js';

// Never importable/exportable, even when listed in the plugin config.
const FORBIDDEN_SLUG_PREFIXES = ['admin::', 'strapi::'];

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

const isImportAuthorized = (slug) => isSlugAuthorized(slug, 'authorizedImports');

const isExportAuthorized = (slug) => isSlugAuthorized(slug, 'authorizedExports');

export { isImportAuthorized, isExportAuthorized };
