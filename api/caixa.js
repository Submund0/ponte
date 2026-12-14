import { caixaHandler } from "../server/handlers.mjs";
export default function handler(req, res) { return caixaHandler(req, res, process.env); }
