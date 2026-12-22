# OMOCL mappings of our own

Not mounted into Eos yet. Eos parses every file in its mapping folders as a
mapping, whatever its name, so this folder is mounted only once it holds a
mapping (#1386 A3 path 2). Keep this README out of the mounted subfolder:
put mappings under `medical_data/` or `person_data/`, as OMOCL does.
Eos already ships OMOCL's own mappings (one pinned commit, see
[`../eos/Dockerfile`](../eos/Dockerfile)). See [`../README.md`](../README.md).
