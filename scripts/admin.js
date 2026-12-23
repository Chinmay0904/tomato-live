import { token } from "../server/auth.js";
console.log(await token("ops", "ADMIN"));
