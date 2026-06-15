---
"@halo-sdk/strategies": minor
---

WS8: computer-use context strategy. New `ComputerUseStrategy` keeps the system + tools prefix untouched (so it stays cached) while trimming the screenshot pile a computer-use loop accumulates: the last N screenshots stay as full images, older ones are replaced with a cheap text stub and their message marked `discardable`. Text content is preserved; image-free messages are untouched.
