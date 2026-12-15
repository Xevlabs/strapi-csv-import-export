import { getModelAttributes } from '../../utils/models.js';
import { csv2json } from 'json-2-csv';


const inputFormatToParser = {
  csv: parseCsv,
};

const InputFormats = Object.keys(inputFormatToParser);

/**
 * Parse input data.
 */
async function parseInputData(format, dataRaw, { slug }) {
  const parser = inputFormatToParser[format];
  if (!parser) {
    throw new Error(`Data input format ${format} is not supported.`);
  }

  const data = await parser(dataRaw, { slug });
  return data;
}

async function parseCsv(dataRaw, { slug }) {
  // json-2-csv keeps a final line break in the last value of the last row.
  const data = csv2json(typeof dataRaw === 'string' ? dataRaw.replace(/[\r\n]+$/, '') : dataRaw);
  return data;
}

export { InputFormats, parseInputData };
