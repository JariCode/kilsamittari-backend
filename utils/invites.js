const crypto = require('crypto');

// Kutsun voimassaolo millisekunteina, 24 tuntia
const KUTSUN_VOIMASSAOLO = 24 * 60 * 60 * 1000;

// 32 tavua on base64url-muodossa aina 43 merkkiä
const KUTSUKOODI_REGEX = /^[A-Za-z0-9_-]{43}$/;

// Luo satunnaisen kutsukoodin selkokielisenä
function luoKutsukoodi() {
  return crypto.randomBytes(32).toString('base64url');
}

// Tarkistaa tyypin ja muodon ennen tiivistystä
function onKelvollinenKutsukoodi(koodi) {
  return typeof koodi === 'string' && KUTSUKOODI_REGEX.test(koodi);
}

// Kantaan tallennetaan vain tämä sha-256 hash
function tiivistaKutsukoodi(koodi) {
  return crypto.createHash('sha256').update(koodi).digest('hex');
}

module.exports = {
  KUTSUN_VOIMASSAOLO,
  luoKutsukoodi,
  onKelvollinenKutsukoodi,
  tiivistaKutsukoodi
};
