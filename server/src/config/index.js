'use strict';

const isArrayOfStrings = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');

const config = {
  default: {
    /**
     * Public hostname of the server.
     */
    serverPublicHostname: '',
    /**
     * Slugs of the collections allowed for import.
     */
    authorizedImports: [],
    /**
     * Slugs of the collections allowed for export.
     */
    authorizedExports: [],
  },
  validator: ({ serverPublicHostname, authorizedImports, authorizedExports } = {}) => {
    if (typeof serverPublicHostname !== 'string') {
      throw new Error('serverPublicHostname has to be a string.');
    }
    if (!isArrayOfStrings(authorizedImports)) {
      throw new Error('authorizedImports has to be an array of strings.');
    }
    if (!isArrayOfStrings(authorizedExports)) {
      throw new Error('authorizedExports has to be an array of strings.');
    }
  },
};

export default config;
