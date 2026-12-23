// The sign-in and the questions behind it, on a server that asks everybody to sign in.
"use strict";
const { DOOR } = require("./support/pages");
// (before the sign-in such a server refuses the first requests of the page itself)
require("./support/pressing").pressing(DOOR, { closed: true, allow: [/^401 /] });
