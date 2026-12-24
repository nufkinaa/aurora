// This machine's address on the home network: for the lines at start-up, and for an
// Apple TV that has to fetch a film from it (routes/airplay.js). A real adapter's
// private IPv4, never a VPN's or a virtual switch's.
//
// A computer can be on the network twice, by a good adapter and by a weak built-in
// one a film does not fit through (1.2 Gbit/s and 6.5 Mbit/s). Which is better the system knows:
// a UDP socket "connected" to an address says which of ours it would speak from, and
// nothing is sent. The one that leads out of the house is the house's: a virtual network
// (libvirt, VirtualBox, a hotspot) looks like any other, and leads nowhere.
"use strict";
const os = require("os");
const dgram = require("dgram");

const NOT_HOME = /nord|hamachi|radmin|tailscale|zerotier|wireguard|openvpn|vethernet|vmware|vmnet|virtualbox|vbox|docker|loopback|wsl|hyper-?v|utun|^br-|^veth/i;
const rank = (ip) => (ip.startsWith("192.168.") ? 0 : ip.startsWith("10.") ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 9);

const candidates = (interfaces = os.networkInterfaces()) => {
  const found = [];
  for (const [name, list] of Object.entries(interfaces)) {
    if (NOT_HOME.test(name)) continue;
    for (const a of list || []) if ((a.family === "IPv4" || a.family === 4) && !a.internal && rank(a.address) < 9) found.push(a.address);
  }
  return found.sort((a, b) => rank(a) - rank(b));
};

const OUTSIDE = "1.1.1.1";
const speaksFrom = (ip) =>
  new Promise((resolve) => {
    const s = dgram.createSocket("udp4");
    const done = (v) => { try { s.close(); } catch {} resolve(v); };
    s.once("error", () => done(null));
    s.connect(9, ip, () => done(s.address().address));
  });

// No way out just now, or only through a VPN: the one the first network's router would see.
const systemsChoice = async (all) => {
  const out = await speaksFrom(OUTSIDE);
  return all.includes(out) ? out : speaksFrom(all[0].replace(/\d+$/, "1"));
};

// Ask again: at start and every hour (an adapter may have come or gone since).
const look = async () => {
  const all = candidates();
  const said = all.length > 1 ? await systemsChoice(all) : null;
  return all.includes(said) ? said : all[0] || null;
};

// For the start-up lines where there is none (a rented server, a VPN alone): the address
// the machine does have. null: not on any network.
const elsewhere = (interfaces = os.networkInterfaces()) => {
  const all = Object.entries(interfaces).flatMap(([name, list]) => (list || []).filter((a) => (a.family === "IPv4" || a.family === 4) && !a.internal && !a.address.startsWith("169.254.")).map((a) => ({ name, ip: a.address })));
  return (all.find((a) => !NOT_HOME.test(a.name)) || all[0] || { ip: null }).ip;
};

// The address of ours that the internet is reached from (null: there is no way out).
const outside = () => speaksFrom(OUTSIDE);

module.exports = { look, elsewhere, outside, _internals: { candidates } };
