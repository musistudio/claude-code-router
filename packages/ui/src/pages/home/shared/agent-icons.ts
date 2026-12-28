import type { CatalogAgent } from "@ccr/core/contracts/agent-catalog";
import iconClaudeColor from "@/assets/agent-logos/claude-color.svg";
import iconCcHaha from "@/assets/agent-logos/cc-haha.svg";
import iconGeminicliColor from "@/assets/agent-logos/geminicli-color.svg";
import iconQwenColor from "@/assets/agent-logos/qwen-color.svg";
import iconGithubcopilot from "@/assets/agent-logos/githubcopilot.svg";
import iconCline from "@/assets/agent-logos/cline.svg";
import iconFactory from "@/assets/agent-logos/factory.svg";
import iconOpenclaw from "@/assets/agent-logos/openclaw.svg";
import iconHermes from "@/assets/agent-logos/hermes.svg";
import iconGoose from "@/assets/agent-logos/goose.svg";
import iconCrush from "@/assets/agent-logos/crush.png";
import iconMistralColor from "@/assets/agent-logos/mistral-color.svg";
import iconOmp from "@/assets/agent-logos/omp.svg";
import iconMimocode from "@/assets/agent-logos/mimocode.svg";
import iconDevecoColor from "@/assets/agent-logos/deveco-color.svg";
import iconStepfun from "@/assets/agent-logos/stepfun.svg";
import iconMothx from "@/assets/agent-logos/mothx.png";
import iconPenguinColor from "@/assets/agent-logos/penguin-color.svg";
import iconOmo from "@/assets/agent-logos/omo.svg";
import iconPrimeAgent from "@/assets/agent-logos/prime-agent.svg";
import iconMu from "@/assets/agent-logos/mu.svg";
import iconFeynman from "@/assets/agent-logos/feynman.svg";
import iconQoder from "@/assets/agent-logos/qoder.svg";
import iconKigi from "@/assets/agent-logos/kigi.svg";
import iconMiniqColor from "@/assets/agent-logos/miniq-color.svg";
import iconPaimon from "@/assets/agent-logos/paimon.svg";
import iconNanobotColor from "@/assets/agent-logos/nanobot-color.svg";
import iconCodebuddyColor from "@/assets/agent-logos/codebuddy-color.svg";
import iconJcode from "@/assets/agent-logos/jcode.svg";
import iconBub from "@/assets/agent-logos/bub.svg";
import iconMinimaxColor from "@/assets/agent-logos/minimax-color.svg";
import iconSnow from "@/assets/agent-logos/snow.png";
import iconMistermorphColor from "@/assets/agent-logos/mistermorph-color.svg";
import iconDimColor from "@/assets/agent-logos/dim-color.svg";
import iconAtomcode from "@/assets/agent-logos/atomcode.png";
import iconAnte from "@/assets/agent-logos/ante.svg";
import iconReasonixColor from "@/assets/agent-logos/reasonix-color.svg";
import iconFx from "@/assets/agent-logos/fx.svg";
import iconMetaColor from "@/assets/agent-logos/meta-color.svg";
import iconCursor from "@/assets/agent-logos/cursor.svg";
import iconZed from "@/assets/agent-logos/zed.svg";
import iconVscode from "@/assets/agent-logos/vscode.svg";
import iconZooCode from "@/assets/agent-logos/zoo-code.png";
import iconAir from "@/assets/agent-logos/air.svg";
import iconCopilotApp from "@/assets/agent-logos/copilot-app.png";
import iconOpenchamber from "@/assets/agent-logos/openchamber.svg";
import iconAside from "@/assets/agent-logos/aside.svg";
import iconDeepseekColor from "@/assets/agent-logos/deepseek-color.svg";
import iconCommandcode from "@/assets/agent-logos/commandcode.svg";
import iconOi from "@/assets/agent-logos/oi.svg";
import iconEmpryoColor from "@/assets/agent-logos/empryo-color.svg";
import iconAstrbot from "@/assets/agent-logos/astrbot.svg";
import iconQwenpaw from "@/assets/agent-logos/qwenpaw.svg";
import iconGrok from "@/assets/agent-logos/grok.svg";
import iconWorkbuddyColor from "@/assets/agent-logos/workbuddy-color.svg";
import iconPencil from "@/assets/agent-logos/pencil.svg";
import iconInfinitaryColor from "@/assets/agent-logos/infinitary-color.svg";
import iconPaseo from "@/assets/agent-logos/paseo.svg";
import iconOpenpencil from "@/assets/agent-logos/openpencil.svg";
import iconOpenbot from "@/assets/agent-logos/openbot.png";
import iconCraftAgentsColor from "@/assets/agent-logos/craft-agents-color.svg";
import iconObsidian from "@/assets/agent-logos/obsidian.svg";
import iconTuanjieCoworkColor from "@/assets/agent-logos/tuanjie-cowork-color.svg";
import iconNewmax from "@/assets/agent-logos/newmax.svg";
import iconPopagent from "@/assets/agent-logos/popagent.png";
import iconPiDesktop from "@/assets/agent-logos/pi-desktop.png";
import iconPiRoamColor from "@/assets/agent-logos/pi-roam-color.svg";
import iconLiveagentColor from "@/assets/agent-logos/liveagent-color.svg";
import iconRaycast from "@/assets/agent-logos/raycast.svg";
import iconTinycast from "@/assets/agent-logos/tinycast.svg";
import iconWox from "@/assets/agent-logos/wox.svg";
import iconJuggler from "@/assets/agent-logos/juggler.svg";
import iconNextaiTranslator from "@/assets/agent-logos/nextai-translator.svg";
import iconDeeptutorColor from "@/assets/agent-logos/deeptutor-color.svg";
import iconKiroColor from "@/assets/agent-logos/kiro-color.svg";
import iconT3code from "@/assets/agent-logos/t3code.svg";
import iconOrca from "@/assets/agent-logos/orca.png";
import iconOpenmausbotColor from "@/assets/agent-logos/openmausbot-color.svg";
import iconAvibe from "@/assets/agent-logos/avibe.png";
import iconKun from "@/assets/agent-logos/kun.png";
import iconNowledgeMem from "@/assets/agent-logos/nowledge-mem.png";
import iconHanako from "@/assets/agent-logos/hanako.png";
import iconOpenCodeReview from "@/assets/agent-logos/open-code-review.svg";
import iconAlma from "@/assets/agent-logos/alma.png";
import iconShelleyColor from "@/assets/agent-logos/shelley-color.svg";
import iconCindy from "@/assets/agent-logos/cindy.png";
import iconAionui from "@/assets/agent-logos/aionui.svg";
import iconCherrystudioColor from "@/assets/agent-logos/cherrystudio-color.svg";
import iconLody from "@/assets/agent-logos/lody.png";
import iconClaudeDesign from "@/assets/agent-logos/claude-design.svg";

export const catalogIcons = {
  "claude-desktop": iconClaudeColor,
  "claude-science": iconClaudeColor,
  "cc-haha": iconCcHaha,
  "gemini": iconGeminicliColor,
  "qwen": iconQwenColor,
  "copilot": iconGithubcopilot,
  "cline": iconCline,
  "droid": iconFactory,
  "openclaw": iconOpenclaw,
  "hermes": iconHermes,
  "goose": iconGoose,
  "crush": iconCrush,
  "vibe": iconMistralColor,
  "omp": iconOmp,
  "mimocode": iconMimocode,
  "deveco": iconDevecoColor,
  "stepcode": iconStepfun,
  "mothx": iconMothx,
  "penguin": iconPenguinColor,
  "omo": iconOmo,
  "prime-agent": iconPrimeAgent,
  "mu": iconMu,
  "feynman": iconFeynman,
  "qoder": iconQoder,
  "qoder-cn": iconQoder,
  "kigi": iconKigi,
  "miniq": iconMiniqColor,
  "paimon": iconPaimon,
  "nanobot": iconNanobotColor,
  "codebuddy": iconCodebuddyColor,
  "jcode": iconJcode,
  "bub": iconBub,
  "minimax-code": iconMinimaxColor,
  "snow": iconSnow,
  "morph": iconMistermorphColor,
  "dim": iconDimColor,
  "atomcode": iconAtomcode,
  "ante": iconAnte,
  "reasonix": iconReasonixColor,
  "fx": iconFx,
  "muse": iconMetaColor,
  "cursor-local": iconCursor,
  "zed": iconZed,
  "vscode": iconVscode,
  "vscode-insiders": iconVscode,
  "vscodium": iconVscode,
  "zoo-code": iconZooCode,
  "copilot-jetbrains": iconGithubcopilot,
  "air": iconAir,
  "air-ide": iconAir,
  "copilot-app": iconCopilotApp,
  "openchamber": iconOpenchamber,
  "aside": iconAside,
  "dsh": iconDeepseekColor,
  "dsh-desktop": iconDeepseekColor,
  "ds-bot": iconDeepseekColor,
  "commandcode": iconCommandcode,
  "oi": iconOi,
  "empryo": iconEmpryoColor,
  "astrbot": iconAstrbot,
  "qwenpaw": iconQwenpaw,
  "grok-app": iconGrok,
  "workbuddy-ai": iconWorkbuddyColor,
  "pencil": iconPencil,
  "infinitary": iconInfinitaryColor,
  "paseo": iconPaseo,
  "openpencil": iconOpenpencil,
  "openbot": iconOpenbot,
  "craft-agents": iconCraftAgentsColor,
  "obsidian": iconObsidian,
  "tuanjie-cowork": iconTuanjieCoworkColor,
  "newmax": iconNewmax,
  "popagent": iconPopagent,
  "pi-desktop": iconPiDesktop,
  "pi-roam": iconPiRoamColor,
  "liveagent": iconLiveagentColor,
  "raycast": iconRaycast,
  "tinycast": iconTinycast,
  "wox": iconWox,
  "juggler": iconJuggler,
  "nextai-translator": iconNextaiTranslator,
  "deeptutor": iconDeeptutorColor,
  "kirocrew": iconKiroColor,
  "t3code": iconT3code,
  "orca": iconOrca,
  "openmausbot": iconOpenmausbotColor,
  "avibe": iconAvibe,
  "kun": iconKun,
  "nowledge-mem": iconNowledgeMem,
  "hanako": iconHanako,
  "open-code-review": iconOpenCodeReview,
  "alma": iconAlma,
  "shelley": iconShelleyColor,
  "cindy": iconCindy,
  "aionui": iconAionui,
  "cherrystudio": iconCherrystudioColor,
  "lody": iconLody,
  "claude-design": iconClaudeDesign
} satisfies Record<CatalogAgent | "claude-design", string>;
