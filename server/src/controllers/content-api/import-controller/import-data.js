import Joi from 'joi';
import { InputFormats } from '../../../services/import/parsers.js';
import { getService } from '../../../utils/utils.js';
import { checkCollectionPermissions, checkParams, handleAsyncError } from '../utils.js';

const bodySchema = Joi.object({
  slug: Joi.string().required(),
  data: Joi.any().required(),
  format: Joi.string()
    .valid(...InputFormats)
    .required(),
  idField: Joi.string(),
});

const importData = async (ctx) => {
  const { user } = ctx.state;

  const { slug, data: dataRaw, format, idField } = checkParams(bodySchema, ctx.request.body);

  await checkCollectionPermissions(ctx, slug, 'import');

  const res = await getService('import').importData(dataRaw, {
      slug,
      format,
      user,
      idField,
    });

  ctx.body = {
    failures: res.failures,
  };
};

export default ({ strapi }) => handleAsyncError(importData);
