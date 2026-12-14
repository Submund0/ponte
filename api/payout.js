import { payoutHandler } from "../server/handlers.mjs";
export default function handler(req, res) { return payoutHandler(req, res, process.env); }
