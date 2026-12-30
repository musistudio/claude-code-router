# Releasing miwu CLI and Docker

Both workflows default to verification only. Select a branch in GitHub Actions and
leave **publish** unchecked to test a candidate without registry writes. A
version tag pushed to GitHub also builds the CLI package. The separate desktop
workflow can publish on tag pushes, so use a branch for rehearsals.

## Prepare the release

- Keep the root, four workspaces and the default image version in
  `docker-compose.release.yml` aligned. Use a stable version such as `4.0.0`.
- Include the new source files (including `docker/cloud.ts`) in the release commit.
- Verify that the Git tag in `native/RESTAI_VERSION` is available in [The-NeXT-AI/restai](https://github.com/The-NeXT-AI/restai).
- Configure the GitHub environments `npm` and `docker` for release tags. Restrict
  who can create release tags and approve deployments.
- For `@musistudio/miwu`, configure npm trusted publishing for the GitHub
  repository `musistudio/miwu`, workflow `cli-package.yml`, environment `npm`.
  If the package must be created first, download the verified `cli-package`
  artifact from the matching tag run, extract it in an empty directory, check
  `sha256sum -c SHA256SUMS` and publish that exact tarball once with an authorized
  npm account using `npm publish ./musistudio-miwu-4.0.0.tgz --access public --ignore-scripts`.
  Configure trusted publishing for subsequent versions. Never publish the same version twice.
- Create the Docker Hub repository `musistudio/miwu`. Set `DOCKER_USERNAME` and
  `DOCKER_PASSWORD` (a Docker Hub write token) in the `docker` environment.

## Verify and publish

1. Run **CLI package** and **Docker Release** on the candidate branch. Check the
   five native binaries, isolated CLI installation, and both native Linux smoke tests.
2. When ready for a real release, select the matching tag, such as `v4.0.0`,
   in each manual workflow run and enable **publish**. Only use this for the
   next stable release, since the rolling tags will move to this version.
3. The npm job verifies the tarball checksum and publishes it via OIDC.
   Docker uploads the tested images as versioned `-amd64` and `-arm64` tags,
   checks the combined manifest, then updates the minor and `latest` tags.
4. Verify the installed command with `npm exec --yes --package=@musistudio/miwu@4.0.0 -- miwu --help`
   and inspect both architectures with `docker buildx imagetools inspect musistudio/miwu:4.0.0`.
   Substitute the actual release version for later releases.
