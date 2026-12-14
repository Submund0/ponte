import { quoteHandler } from "../server/handlers.mjs";
export default function handler(req, res) { return quoteHandler(req, res, process.env); }
