#!/usr/bin/env node
"use strict";
const { auditFile, listImages } = require("../src/index.js");

const args = process.argv.slice(2);
let json = false;
let failOnGps = false;
let recursive = true;
const targets = [];
for (const a of args) {
  if (a === "--json") json = true;
  else if (a === "--fail-on-gps") failOnGps = true;
  else if (a === "--no-recursive") recursive = false;
  else if (a === "-h" || a === "--help") {
    console.log(`Usage: photo-metadata-audit [--json] [--fail-on-gps] [--no-recursive] <file-or-folder> ...
Lists camera, lens, date, software and GPS fields found in JPEG, PNG and WebP files.
It only reads files. It never edits, moves or uploads anything.

Exit code 0: done. With --fail-on-gps, exit code 1 if any file has GPS coordinates.
Exit code 2: a path could not be read.`);
    process.exit(0);
  } else targets.push(a);
}
if (targets.length === 0) {
  console.error("Give at least one file or folder. Try --help.");
  process.exit(2);
}
let code = 0;
const results = [];
try {
  for (const t of targets) for (const f of listImages(t, recursive)) results.push(auditFile(f));
} catch (err) {
  console.error(err.message);
  process.exit(2);
}
if (json) {
  console.log(JSON.stringify(results, null, 2));
} else {
  for (const r of results) {
    const f = r.fields;
    const bits = [];
    if (!r.format) bits.push("not a JPEG, PNG or WebP file");
    else if (!r.hasExif) bits.push("no EXIF block");
    else {
      if (f.make || f.model) bits.push(`camera: ${[f.make, f.model].filter(Boolean).join(" ")}`);
      if (f.lens) bits.push(`lens: ${f.lens}`);
      if (f.dateTaken) bits.push(`date: ${f.dateTaken}`);
      if (f.software) bits.push(`software: ${f.software}`);
      if (f.orientation && f.orientation !== 1) bits.push(`orientation tag: ${f.orientation}`);
      if (f.gps) bits.push(`GPS: ${f.gps.latitude}, ${f.gps.longitude}`);
      else if (f.hasGpsBlock) bits.push("GPS block present, no usable coordinates");
    }
    if (r.xmpPresent) bits.push("XMP block present (not read here)");
    console.log(`${r.file}: ${bits.join("; ")}`);
  }
  const withGps = results.filter((r) => r.fields && r.fields.gps).length;
  console.log(`\n${results.length} file(s) checked, ${withGps} with GPS coordinates.`);
}
if (failOnGps && results.some((r) => r.fields && r.fields.gps)) code = 1;
process.exit(code);
