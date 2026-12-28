import { spawnSync } from "node:child_process";
import { prepareLocalGatewayPackage, projectRoot } from "./docker-local-gateway.mjs";

const imageName = process.env.MIWU_DOCKER_IMAGE || "miwu:local";
const args = process.argv.slice(2);

prepareLocalGatewayPackage();

const dockerArgs = ["build", "-t", imageName, ".", ...args];
const result = spawnSync("docker", dockerArgs, {
  cwd: projectRoot,
  stdio: "inherit"
});

process.exit(result.status ?? 1);
