// Gera o par de chaves do push (VAPID). Uso: npm run vapid
const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
const publica = Buffer.from(await crypto.subtle.exportKey("raw", par.publicKey));
const { d } = await crypto.subtle.exportKey("jwk", par.privateKey);
console.log(`VAPID_PUBLIC_KEY=${publica.toString("base64url")}\nVAPID_PRIVATE_KEY=${d}`);
