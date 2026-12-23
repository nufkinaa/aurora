// The server's address on the home network (src/lib/lanaddr.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const lanaddr = require("../src/lib/lanaddr");

const v4 = (address, internal = false) => [{ family: "IPv4", address, internal }, { family: "IPv6", address: "fe80::1", internal }];

test("a real adapter's private address, never a VPN's or a virtual switch's", () => {
  const of = (all) => lanaddr._internals.candidates(all);
  assert.deepEqual(of({ "Radmin VPN": v4("26.1.2.3"), NordLynx: v4("10.5.0.2"), "vEthernet (WSL (Hyper-V firewall))": v4("172.24.224.1"), "Wi-Fi": v4("192.168.1.20"), Loopback: v4("127.0.0.1", true) }), ["192.168.1.20"]);
  assert.deepEqual(of({ eth1: v4("10.0.0.7"), eth0: v4("192.168.1.9"), "Ethernet 3": v4("169.254.1.1"), wan: v4("93.184.216.34") }), ["192.168.1.9", "10.0.0.7"]);
  assert.equal(lanaddr.address({ tailscale0: v4("100.64.0.3") }), null);
});

test("a server with no home network names the address it has", () => {
  assert.equal(lanaddr.elsewhere({ lo: v4("127.0.0.1", true), tailscale0: v4("100.64.0.3"), eth0: v4("93.184.216.34") }), "93.184.216.34");
  assert.equal(lanaddr.elsewhere({ lo: v4("127.0.0.1", true), eth0: v4("169.254.8.1") }), null);
});

test("on the network twice: the address the system itself would speak from", async () => {
  const said = await lanaddr.look();
  const all = lanaddr._internals.candidates();
  if (!all.length) return assert.equal(said, null);
  assert.ok(all.includes(said));
  assert.equal(lanaddr.address(), said);
  // (that adapter is gone: the next one)
  assert.equal(lanaddr.address({ eth0: v4("192.168.99.4") }), "192.168.99.4");
});
