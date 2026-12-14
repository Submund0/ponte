import { historyHandler } from "../server/handlers.mjs";
export default function handler(req, res) { return historyHandler(req, res, process.env); }
