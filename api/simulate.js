import { simulateHandler } from "../server/handlers.mjs";
export default function handler(req, res) { return simulateHandler(req, res, process.env); }
