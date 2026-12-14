import Joi from 'joi';
import { InputFormats } from '../../../services/import/parsers.js';
import { getService } from '../../../utils/utils.js';
import { isImportAuthorized } from '../../../utils/authorization.js';
import { checkParams, handleAsyncError } from '../utils.js';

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

  if (!isImportAuthorized(slug)) {
    return ctx.forbidden();
  }

  const fileContent = await getService('import').parseInputData(format, dataRaw, { slug });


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
