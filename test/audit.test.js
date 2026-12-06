"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { auditBuffer, auditFile, listImages } = require("../src/index.js");

const FIXTURES = require("./fixtures.js");
const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "pma-fixtures-"));
for (const [name, b64] of Object.entries(FIXTURES)) fs.writeFileSync(path.join(fixtureDir, name), Buffer.from(b64, "base64"));
const fx = (n) => path.join(fixtureDir, n);
const bin = path.join(__dirname, "..", "bin", "photo-metadata-audit.js");

// The fixtures were written by Pillow with these values:
const EXPECT = {
  make: "TestMake",
  model: "TestCam 1",
  software: "TestSoft 2.0",
  orientation: 6,
  dateTaken: "2026:01:02 03:04:05",
  lens: "TestLens 50mm",
};

for (const name of ["gps.jpg", "gps.png", "gps.webp"]) {
  test(`reads camera, lens, date and GPS from ${name}`, () => {
    const r = auditFile(fx(name));
    assert.equal(r.hasExif, true);
    for (const [k, v] of Object.entries(EXPECT)) assert.equal(r.fields[k], v, k);
    assert.deepEqual(r.fields.gps, { latitude: 48.858333, longitude: -2.294583, altitude: undefined });
  });
}

test("detects formats", () => {
  assert.equal(auditFile(fx("gps.jpg")).format, "jpeg");
  assert.equal(auditFile(fx("gps.png")).format, "png");
  assert.equal(auditFile(fx("gps.webp")).format, "webp");
});

test("a file with no EXIF reports hasExif false", () => {
  for (const n of ["plain.jpg", "plain.png"]) {
    const r = auditFile(fx(n));
    assert.equal(r.hasExif, false, n);
    assert.equal(r.fields, null, n);
  }
});

test("camera fields without GPS give gps null", () => {
  const r = auditFile(fx("camera-only.jpg"));
  assert.equal(r.fields.make, "NoGpsMake");
  assert.equal(r.fields.gps, null);
  assert.equal(r.fields.hasGpsBlock, false);
});

test("big-endian TIFF block is read", () => {
  // Hand-built "MM" EXIF with a single IFD0 entry: Make = "BE"
  const tiff = Buffer.concat([
    Buffer.from("MM"),
    Buffer.from([0, 42, 0, 0, 0, 8]),
    Buffer.from([0, 1]), // one entry
    Buffer.from([0x01, 0x0f, 0, 2, 0, 0, 0, 3]), // tag Make, ASCII, count 3
    Buffer.from("BE\0\0", "latin1"), // value inline (3 bytes + pad)
    Buffer.from([0, 0, 0, 0]), // next IFD
  ]);
  const seg = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(seg.length + 2);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), len, seg, Buffer.from([0xff, 0xd9])]);
  const r = auditBuffer(jpeg);
  assert.equal(r.fields.make, "BE");
});

test("XMP packet in a JPEG is reported but not parsed", () => {
  const ns = Buffer.from("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>", "latin1");
  const len = Buffer.alloc(2);
  len.writeUInt16BE(ns.length + 2);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), len, ns, Buffer.from([0xff, 0xd9])]);
  const r = auditBuffer(jpeg);
  assert.equal(r.xmpPresent, true);
  assert.equal(r.hasExif, false);
});

test("garbage and truncated input do not throw", () => {
  assert.equal(auditBuffer(Buffer.from("hello world")).format, null);
  const full = fs.readFileSync(fx("gps.jpg"));
  for (const cut of [2, 10, 30, 60, 120]) assert.doesNotThrow(() => auditBuffer(full.subarray(0, cut)));
  const png = fs.readFileSync(fx("gps.png"));
  for (const cut of [8, 20, 40, 100]) assert.doesNotThrow(() => auditBuffer(png.subarray(0, cut)));
});

test("listImages walks folders and filters by extension", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pma-"));
  fs.mkdirSync(path.join(dir, "sub"));
  fs.copyFileSync(fx("gps.jpg"), path.join(dir, "a.JPG"));
  fs.copyFileSync(fx("plain.png"), path.join(dir, "sub", "b.png"));
  fs.writeFileSync(path.join(dir, "notes.txt"), "x");
  assert.equal(listImages(dir).length, 2);
  assert.equal(listImages(dir, false).length, 1);
});

test("cli: lists GPS and exits 1 only with --fail-on-gps", () => {
  const plain = spawnSync("node", [bin, fx("gps.jpg")], { encoding: "utf8" });
  assert.equal(plain.status, 0);
  assert.match(plain.stdout, /GPS: 48\.858333, -2\.294583/);
  assert.match(plain.stdout, /orientation tag: 6/);
  assert.match(plain.stdout, /1 file\(s\) checked, 1 with GPS/);
  const strict = spawnSync("node", [bin, "--fail-on-gps", fx("gps.jpg")], { encoding: "utf8" });
  assert.equal(strict.status, 1);
  const clean = spawnSync("node", [bin, "--fail-on-gps", fx("plain.jpg"), fx("camera-only.jpg")], { encoding: "utf8" });
  assert.equal(clean.status, 0);
});

test("cli: --json output parses, missing path exits 2", () => {
  const j = spawnSync("node", [bin, "--json", fx("gps.webp")], { encoding: "utf8" });
  assert.equal(JSON.parse(j.stdout)[0].format, "webp");
  const bad = spawnSync("node", [bin, "/no/such/folder"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
});

test("the tool never modifies a file", () => {
  const before = fs.readFileSync(fx("gps.jpg"));
  auditFile(fx("gps.jpg"));
  assert.deepEqual(fs.readFileSync(fx("gps.jpg")), before);
});
