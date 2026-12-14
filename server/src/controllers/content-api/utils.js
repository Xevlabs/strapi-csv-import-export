import { isCustomSlug } from '../../config/constants.js';
import { BusinessError } from '../../utils/errors.js';
import { getModel } from '../../utils/models.js';

/**
 * Check an object's properties based on a validation schema
 * @param {*} schema - Validation schema
 * @param {*} obj - Object to check properties
 * @param {Object} options
 * @param {boolean} [options.allowUnknown] - Whether to allow unknown properties (default: false)
 * @returns Object with values checked and parsed
 */
export const checkParams = (schema, obj, options = {}) => {
  const allowUnknown = options.allowUnknown || false;

  const validation = schema.validate(obj, {
    abortEarly: false,
    allowUnknown,
  });

  if (validation.error) {
    const error = validation.error.details.map((detail) => detail.message).join(', ');
    throw new BusinessError(error);
  }

  return validation.value;
};

const UPLOAD_SCOPES = {
  export: ['plugin::upload.content-api.find'],
  import: ['plugin::upload.content-api.upload'],
};

/**
 * Check that the caller's own role / API token can access the collection, on top of the plugin action.
 * @param {*} ctx
 * @param {string} slug
 * @param {("export"|"import")} operation
 * @throws when the caller is not allowed to read (export) or write (import) the collection
 */
export const checkCollectionPermissions = async (ctx, slug, operation) => {
  let scope;
  if (isCustomSlug(slug)) {
    scope = UPLOAD_SCOPES[operation];
  } else if (operation === 'export') {
    scope = [`${slug}.find`];
  } else if (getModel(slug)?.kind === 'singleType') {
    scope = [`${slug}.update`];
  } else {
    scope = [`${slug}.create`, `${slug}.update`];
  }

  await strapi.get('auth').verify(ctx.state.auth, { scope });
};

export const handleAsyncError =(fn) => async (ctx) => {
  try {
    const res = await fn(ctx);
    return res;
  } catch (err) {
    strapi.log.error(err);

    if (err instanceof BusinessError) {
      ctx.status = 400;
      ctx.body = {
        message: err.message,
        code: err.code,
      };
    } else {
      throw err;
    }
  }
};
