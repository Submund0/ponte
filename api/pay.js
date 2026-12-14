import { payHandler } from "../server/handlers.mjs";
export default function handler(req, res) { return payHandler(req, res, process.env); }
