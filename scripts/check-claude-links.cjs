'use strict';

// cheerio-select still calls isTag through domutils. Version 4 moved it to
// domhandler. Limit the compatibility export to this link checker process.
const domutils = require('domutils');
require.cache[require.resolve('domutils')].exports = {
  ...domutils,
  isTag: require('domhandler').isTag,
};
require('markdown-link-check/markdown-link-check');
