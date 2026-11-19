# Approved Madhan-6 branch integration

The user requested a new branch and integration in the existing checkout. Branch: `feat/madhan-6-browser-optimization`. Preserve the rejected Pocket experiments as failure evidence; never select them.

The optimized FP32 source is local and listener-approved. Add a staging command that verifies its exact manifest and file hashes before copying only public derived assets to an ignored static preview directory. The existing worker build reads an ignored local preview configuration and pins that manifest. Without the configuration, builds retain the existing public source. This provides a real local website preview without publishing model assets or changing production.

- [x] Test model-source validation, default compatibility, and rejection of unapproved preview sources before implementing the source configuration and staging command.
- [x] Wire the selected source and pinned preview manifest into the existing worker/build; remove the stale fixed download-size label.
- [x] Stage the approved actual model, verify served hashes, and exercise the website's local model path and speech behavior in a real browser.
- [x] Run Node/Python checks, application build and browser regressions; review the integration and commit the branch changes locally.

The CPU deadline remains unmet. This branch integrates accepted F5 optimizations; it does not introduce a different voice or claim sub-minute inference on arbitrary hardware. No push or deployment is included.

## Hosted pin

The user then authorized Hugging Face use. The approved bundle and model card were uploaded to the separate branch `optimized-fp32-20261119`, commit `c8ab800104d4c27297ebe4f2eabe922c3a9dd42c`; `main` stays at `3b9ebb205a5a511392b34c1af47b92fa5a350f0f` for rollback. Remote manifest SHA-256 and every listed asset's size and LFS SHA-256 matched the approved manifest. `lib/madhan-source.mjs` now pins that commit plus the manifest's size and hash by default. Checks (60 Node tests), the production build and all four Madhan browser tests passed against the hosted assets, including real WebGPU generation.
