"use strict";
// An iPhone on its side: every page looked at, nothing pressed.
const { PAGES } = require("./support/pages");
require("./support/pressing").pressing(PAGES, { devices: ["iPhone on its side"], eyes: true });
