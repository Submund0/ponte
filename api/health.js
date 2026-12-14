import { healthHandler } from "../server/handlers.mjs";
export default function handler(req, res) { return healthHandler(req, res, process.env); }
