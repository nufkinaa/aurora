// The skip-intro ranges, shared by the player's routes and the admin's. ONE
// JsonStore instance: two on the same file would overwrite each other's delayed
// writes.
const path = require("path");
const config = require("../config");
const { JsonStore } = require("./jsonstore");

module.exports = new JsonStore(path.join(config.DATA_DIR, "intros.json"), {});
