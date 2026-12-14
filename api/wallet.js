import { walletHandler } from "../server/handlers.mjs";
export default function handler(req, res) { return walletHandler(req, res, process.env); }
