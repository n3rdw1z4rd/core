import { serveGraphEvaluation } from "@n3rdw1z4rd/core/smoke-ui/node-graph/worker";
import { registerMyNodes } from "./my-nodes";

serveGraphEvaluation({ register: registerMyNodes });
