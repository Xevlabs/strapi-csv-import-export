import { strings } from '@strapi/utils';
import dns from 'dns';
import fs from 'fs';
import fse from 'fs-extra';
import http from 'http';
import https from 'https';
import last from 'lodash/last';
import trim from 'lodash/trim';
import net from 'net';
import os from 'os';
import path from 'path';
import fetch from 'node-fetch';
import { isObjectSafe } from '../../../../libs/objects.js';

async function findOrImportFile(fileEntry, user, { allowedFileTypes, allowImport = false }) {
  let obj = {};
  if (typeof fileEntry === 'string') {
    obj.url = fileEntry;
  } else if (isObjectSafe(fileEntry)) {
    obj = fileEntry;
  } else {
    throw new Error(`Invalid data format '${typeof fileEntry}' to import media. Only 'string', 'number', 'object' are accepted.`);
  }

  if (obj.url) {
    const fileData = getFileDataFromRawUrl(obj.url);
    if (!obj.name) {
      obj.name = fileData.name;
    }
    if (!obj.hash) {
      obj.hash = fileData.hash;
    }
  }

  let file = await findFile(obj, user, allowedFileTypes, allowImport);

  if (file && !isExtensionAllowed(file.ext.substring(1), allowedFileTypes)) {
    file = null;
  }

  return file;
}

const findFile = async ({ hash, name, url, alternativeText, caption }, user, allowedFileTypes, allowImport = false) => {
  let file = null;

  if (!file && hash) {
    [file] = await strapi.documents('plugin::upload.file').findMany({
      filters: {
        hash: { $startsWith: hash },
      },
      limit: 1,
    });
  }
  if (!file && name) {
    [file] = await strapi.documents('plugin::upload.file').findMany({ filters: { name }, limit: 1 });
  }
  if (!file && url) {
    const checkResult = isValidFileUrl(url, allowedFileTypes);
    if (checkResult.isValid) {
      file = await findFile({ hash: checkResult.fileData.hash, name: checkResult.fileData.fileName }, user, allowedFileTypes);

      if (!file && !allowImport) {
        throw new Error(`File ${url} is not in the media library, and importing media is not authorized.`);
      }
      if (!file) {
        file = await importFile({ url: checkResult.fileData.rawUrl, name: name, alternativeText: alternativeText, caption: caption }, user);
      }
    }
  }

  return file;
};

const importFile = async ({ url, name, alternativeText, caption }, user) => {
  let file;
  try {
    file = await fetchFile(url);

    let [uploadedFile] = await strapi
      .plugin('upload')
      .service('upload')
      .upload(
        {
          files: {
            name: file.name,
            type: file.type,
            size: file.size,
            path: file.path,
          },
          data: {
            fileInfo: {
              name: name || file.name,
              alternativeText: alternativeText || '',
              caption: caption || '',
            },
          },
        },
        { user },
      );

    return uploadedFile;
  } catch (err) {
    strapi.log.error(err);
    throw err;
  } finally {
    if (file?.path) {
      deleteFileIfExists(file?.path);
    }
  }
};

const MAX_FILE_SIZE = 100 * 1024 * 1024;
const MAX_REDIRECTS = 5;

// Private, loopback, link-local and unspecified ranges: the server must not fetch urls pointing to them.
const blockedAddresses = new net.BlockList();
[
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
].forEach(([address, prefix]) => blockedAddresses.addSubnet(address, prefix, 'ipv4'));
[
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
].forEach(([address, prefix]) => blockedAddresses.addSubnet(address, prefix, 'ipv6'));

const isBlockedAddress = (address) => blockedAddresses.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4');

// Checked when the connection is made, so that a hostname cannot resolve to another address after validation.
const lookupPublicAddress = (hostname, options, callback) => {
  dns.lookup(hostname, options, (err, address, family) => {
    const addresses = Array.isArray(address) ? address.map((entry) => entry.address) : [address];
    if (!err && addresses.some(isBlockedAddress)) {
      return callback(new Error(`host ${hostname} resolves to a private address`));
    }
    callback(err, address, family);
  });
};

const agents = {
  'http:': new http.Agent({ lookup: lookupPublicAddress }),
  'https:': new https.Agent({ lookup: lookupPublicAddress }),
};

const assertPublicHttpUrl = (url) => {
  if (!agents[url.protocol]) {
    throw new Error(`protocol ${url.protocol} is not allowed`);
  }
  // Ip addresses are not resolved, so they never reach the lookup.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isBlockedAddress(host)) {
    throw new Error(`host ${host} is a private address`);
  }
};

const fetchPublicUrl = async (rawUrl) => {
  let url = new URL(rawUrl);
  // Redirects are followed by hand, so that each hop is checked.
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    assertPublicHttpUrl(url);
    const response = await fetch(url, { agent: agents[url.protocol], redirect: 'manual', size: MAX_FILE_SIZE });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      url = new URL(location, url);
      continue;
    }
    if (!response.ok) {
      throw new Error(`unexpected response status ${response.status}`);
    }
    return response;
  }
  throw new Error('too many redirects');
};

const fetchFile = async (url) => {
  try {
    const response = await fetchPublicUrl(url);
    const contentType = response.headers.get('content-type')?.split(';')?.[0] || '';
    const contentLength = parseInt(response.headers.get('content-length') || '0', 10) || 0;
    const buffer = await response.buffer();
    const fileData = getFileDataFromRawUrl(url);
    const filePath = await writeFile(fileData.name, buffer);
    return {
      name: fileData.name,
      type: contentType,
      size: contentLength,
      path: filePath,
    };
  } catch (error) {
    throw new Error(`Tried to fetch file from url ${url} but failed with error: ${error.message}`);
  }
};

const writeFile = async (name, content) => {
  const tmpWorkingDirectory = await fse.mkdtemp(path.join(os.tmpdir(), 'strapi-upload-'));

  const filePath = path.join(tmpWorkingDirectory, name);
  try {
    fs.writeFileSync(filePath, content);
    return filePath;
  } catch (err) {
    strapi.log.error(err);
    throw err;
  }
};

const deleteFileIfExists = (filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    fs.rmSync(filePath);
  }
};

const isValidFileUrl = (url, allowedFileTypes) => {
  try {
    const fileData = getFileDataFromRawUrl(url);

    return {
      isValid: isExtensionAllowed(fileData.extension, allowedFileTypes),
      fileData: {
        hash: fileData.hash,
        fileName: fileData.name,
        rawUrl: url,
      },
    };
  } catch (err) {
    strapi.log.error(err);
    return {
      isValid: false,
      fileData: {
        hash: '',
        fileName: '',
        rawUrl: '',
      },
    };
  }
};

const isExtensionAllowed = (ext, allowedFileTypes) => {
  const checkers = allowedFileTypes.map(getFileTypeChecker);
  return checkers.some((checker) => checker(ext));
};

const ALLOWED_AUDIOS = ['mp3', 'wav', 'ogg'];
const ALLOWED_IMAGES = ['png', 'gif', 'jpg', 'jpeg', 'svg', 'bmp', 'tif', 'tiff'];
const ALLOWED_VIDEOS = ['mp4', 'avi'];

/** See Strapi file allowedTypes for object keys. */
const fileTypeCheckers = {
  any: (ext) => true,
  audios: (ext) => ALLOWED_AUDIOS.includes(ext),
  files: (ext) => true,
  images: (ext) => ALLOWED_IMAGES.includes(ext),
  videos: (ext) => ALLOWED_VIDEOS.includes(ext),
};

const getFileTypeChecker = (type) => {
  const checker = fileTypeCheckers[type];
  if (!checker) {
    throw new Error(`Strapi file type ${type} not handled.`);
  }
  return checker;
};

const getFileDataFromRawUrl = (rawUrl) => {
  const parsedUrl = new URL(decodeURIComponent(rawUrl));

  const name = trim(parsedUrl.pathname, '/').replace(/\//g, '-');
  const extension = parsedUrl.pathname.split('.').pop()?.toLowerCase() || '';
  const hash = strings.nameToSlug(name.slice(0, -(extension.length + 1)) || '', { separator: '_', lowercase: false });

  return {
    hash,
    name,
    extension,
  };
};

export { findOrImportFile };