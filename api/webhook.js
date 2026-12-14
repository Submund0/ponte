import { webhookHandler } from "../server/handlers.mjs";
export default function handler(req, res) { return webhookHandler(req, res, process.env); }
