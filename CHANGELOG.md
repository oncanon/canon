# Changelog

## [0.3.0](https://github.com/oncanon/canon/compare/v0.2.0...v0.3.0) (2026-12-01)


### Features

* **web:** show the install command and latest release on the home page ([#23](https://github.com/oncanon/canon/issues/23)) ([02d32c7](https://github.com/oncanon/canon/commit/02d32c75fd3657d2015f1ae8aaa02bf41e1b7571))

## [0.2.0](https://github.com/oncanon/canon/compare/v0.1.3...v0.2.0) (2026-11-30)


### Features

* **report:** add tree, state diagram and pseudocode views ([#15](https://github.com/oncanon/canon/issues/15)) ([ba01dd3](https://github.com/oncanon/canon/commit/ba01dd31fc5e6bf356e27a9d324708badc75f8fb))
* **verify:** rebuild render-policy/1 packets from a given source with --source ([#22](https://github.com/oncanon/canon/issues/22)) ([a262bb1](https://github.com/oncanon/canon/commit/a262bb14df4c9459b164f0f36f84115e85e9fc2c))


### Bug Fixes

* **site:** style diagram nodes with the class names the renderer emits ([#19](https://github.com/oncanon/canon/issues/19)) ([1a72b80](https://github.com/oncanon/canon/commit/1a72b8051a5fa902499f528a523f57ab609de228))

## [0.1.3](https://github.com/oncanon/canon/compare/v0.1.2...v0.1.3) (2026-11-30)


### Bug Fixes

* **test:** name pandoc in every sitrep test's failure when it's missing ([c577b5f](https://github.com/oncanon/canon/commit/c577b5fe52f77f743aa03cf53c4d82b5bcd5b9b1))

## [0.1.2](https://github.com/oncanon/canon/compare/v0.1.1...v0.1.2) (2026-11-25)


### Bug Fixes

* **test:** pin golden content-ID and version-generator assertions to their recorded version ([b9dfd52](https://github.com/oncanon/canon/commit/b9dfd5208a20cbebbc46242e053f9f3320bdfcd5))

## [0.1.1](https://github.com/oncanon/canon/compare/v0.1.0...v0.1.1) (2026-11-25)


### Bug Fixes

* **server:** rotate server.log only when fd and path are the same file ([816b8bb](https://github.com/oncanon/canon/commit/816b8bb5fcef490bb763e05cb52faa407ff1b8cf))
* **server:** stop logging successful /healthz and cap+rotate server.log ([ccd1f4e](https://github.com/oncanon/canon/commit/ccd1f4ebe8bfeedcc0ce635f78560fcaebe70350))
* **test:** make pandoc handling consistent across the sitrep suite ([a27f992](https://github.com/oncanon/canon/commit/a27f992766f9b793fe768d7cbc60cd8e099cbf5e))
* **test:** strip the run token explicitly instead of relying on host SIP state ([d3883ab](https://github.com/oncanon/canon/commit/d3883ab5910b3fe157743451decf4ac01bb6968a))

## 0.1.0 (2026-11-24)


### Features

* initial public release of Canon ([9e12621](https://github.com/oncanon/canon/commit/9e126210a4de2eb11c323a6328e299a2a860b180))


### Bug Fixes

* **deps:** sync package-lock.json with package.json ([539be93](https://github.com/oncanon/canon/commit/539be93d28f0fe8db551de8c63e29e7b79745283))
* **site:** make oncanon.dev the primary domain ([28f0b33](https://github.com/oncanon/canon/commit/28f0b33e1c444b5ea9e31d6b41a000689657888a))
