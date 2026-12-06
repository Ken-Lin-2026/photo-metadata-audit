# photo-metadata-audit

A small, read-only command line tool for the check you do before you share a photo: **what is stored beside the pixels?** It walks a file or a folder and lists the camera, lens, date taken, software, orientation tag and GPS coordinates it finds in JPEG, PNG and WebP files.

No dependencies. Node 18 or newer. It never edits, moves or uploads a file, and it makes no network requests.

## Install and run

```bash
git clone https://github.com/Ken-Lin-2026/photo-metadata-audit.git
cd photo-metadata-audit
node bin/photo-metadata-audit.js ~/Pictures/to-share
```

Example output (for three small test images):

```text
camera-only.jpg: camera: NoGpsMake NoGpsModel
gps.jpg: camera: TestMake TestCam 1; lens: TestLens 50mm; date: 2026:01:02 03:04:05; software: TestSoft 2.0; orientation tag: 6; GPS: 48.858333, -2.294583
plain.jpg: no EXIF block

3 file(s) checked, 1 with GPS coordinates.
```

Options:

| Option | Meaning |
| --- | --- |
| `--json` | Print one JSON array with every field |
| `--fail-on-gps` | Exit with code 1 if any file has GPS coordinates. Handy as a last check in a script |
| `--no-recursive` | Do not descend into sub folders |

Exit codes: `0` done, `1` only with `--fail-on-gps` when coordinates were found, `2` a path could not be read.

From code:

```js
const { auditFile } = require("./src/index.js");
const r = auditFile("photo.jpg");
console.log(r.fields && r.fields.gps); // { latitude, longitude, altitude } or null
```

## What it reads

- **JPEG:** the Exif block in an `APP1` segment.
- **PNG:** the `eXIf` chunk.
- **WebP:** the `EXIF` chunk.
- From those blocks only: Make, Model, Software, Orientation, date taken (falls back to the file's DateTime tag), LensModel, and the GPS latitude, longitude and altitude.
- It also tells you when an **XMP** packet is present in a JPEG, PNG or WebP file, but it does not read it.

## What it does not do

- **It does not remove anything.** It only reports. To save a copy without the metadata, you need another tool.
- **It does not read XMP, IPTC, maker notes, or PNG text chunks.** A location stored only in XMP will not appear in the coordinates, so "no GPS" means "no GPS in the Exif block", not "no location anywhere in the file". When an XMP packet is present the tool says so; treat that as a prompt to check further.
- **HEIC, camera raw, TIFF, GIF and video files are not read.** They are skipped by the folder walk, and a file passed by name is reported as "not a JPEG, PNG or WebP file".
- **It is not a forensic dump.** Only the fields listed above are looked up.
- Altitude is reported but reference-level conventions are not interpreted beyond the sign flag.
- It does not tell you whether a photo shows a face, a plate or a house number. Metadata is not the picture.

## Related

For a single photo in the browser, with a download button that saves a copy without the metadata, see the [EXIF Viewer on PC Tools Online](https://pctoolsonline.com/tools/exif-viewer.html). It reads the same family of files in the tab and explains the orientation-tag catch when you strip a JPEG.

## Tests

```bash
npm test
```

The fixtures in `test/fixtures.js` are tiny images written with Pillow with known values, stored as base64 and written to a temp folder when the tests run: a JPEG, a PNG and a WebP with camera, lens, date and GPS fields, a camera-only JPEG, and two files with no EXIF. The tests also cover a hand-built big-endian Exif block, an XMP-only JPEG, truncated and garbage input, folder walking, the command line exit codes, and that files are left unchanged.

## License

MIT. See `LICENSE`.
