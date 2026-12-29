const net = require('net');
const { ipKeyGenerator } = require('express-rate-limit');

// Palauttaa yritysrajan avaimen käyttäjän oikean IP-osoitteen mukaan
// Renderin edessä on Cloudflare, joten req.ip voi olla Cloudflaren osoite
// Cloudflare asettaa otsakkeen itse, joten käyttäjä ei voi väärentää sitä
function asiakkaanAvain(req) {
  let ip = req.ip;

  // Kehityksessä Cloudflarea ei ole välissä, joten otsakkeeseen ei luoteta
  if (process.env.NODE_ENV === 'production') {
    const cloudflareIp = req.get('cf-connecting-ip');

    if (net.isIP(cloudflareIp || '')) {
      ip = cloudflareIp;
    }
  }

  // IPv6-osoitteesta käytetään vain verkko-osaa, jottei rajaa voi kiertää
  // vaihtamalla osoitetta saman verkon sisällä
  return ipKeyGenerator(ip);
}

module.exports = { asiakkaanAvain };
