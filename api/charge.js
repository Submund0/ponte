import { chargeHandler } from "../server/handlers.mjs";
export default function handler(req, res) { return chargeHandler(req, res, process.env); }
