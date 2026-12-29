const express = require('express');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const User = require('../models/User');
const Invite = require('../models/Invite');
const { isValidUsername, isValidPassword } = require('../utils/validators');
const { kirjaaLoki } = require('../utils/logger');
const { onKelvollinenKutsukoodi, tiivistaKutsukoodi } = require('../utils/invites');
const { asiakkaanAvain } = require('../utils/clientIp');
const { asetaIstuntoEvaste, onVoimassaOlevaVersio } = require('../utils/session');

const router = express.Router();

// Bcrypt-kierrokset, samat oikeille salasanoille ja valetiivisteelle
const BCRYPT_KIERROKSET = 12;

// Valetiiviste vertailuun, kun käyttäjätunnusta ei ole
// Luodaan satunnaisesta arvosta, joten mikään tunnettu salasana ei täsmää
const VALETIIVISTE = bcrypt.hashSync(
  crypto.randomBytes(32).toString('hex'),
  BCRYPT_KIERROKSET
);

// Bruteforce-suojaus kirjautumiselle, vain epäonnistuneet yritykset lasketaan
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  keyGenerator: asiakkaanAvain,
  message: { error: 'Liian monta yritystä. Yritä myöhemmin uudelleen.' },
  standardHeaders: true,
  legacyHeaders: false
});

// Kutsukoodien arvailun ja massarekisteröinnin esto
const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: asiakkaanAvain,
  message: { error: 'Liian monta yritystä. Yritä myöhemmin uudelleen.' },
  standardHeaders: true,
  legacyHeaders: false
});

// Yleinen raja istunnon tarkistukselle ja uloskirjautumiselle
const istuntoLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  keyGenerator: asiakkaanAvain,
  message: { error: 'Liian monta pyyntöä. Yritä myöhemmin uudelleen.' },
  standardHeaders: true,
  legacyHeaders: false
});

// Sama virhe kaikille kelpaamattomille kutsuille, ei paljasteta syytä
const KUTSUVIRHE = { error: 'Kutsu ei ole voimassa' };

// Hakuehto käyttämättömälle ja voimassa olevalle kutsulle
function avoinKutsu(codeHash) {
  return { codeHash, usedAt: null, expiresAt: { $gt: new Date() } };
}

// Vapauttaa varatun kutsun, ei peitä alkuperäistä virhettä jos vapautus epäonnistuu
async function vapautaKutsu(kutsuId) {
  try {
    await Invite.updateOne({ _id: kutsuId }, { $set: { usedAt: null } });
  } catch (err) {
    console.error('Kutsun vapautus epäonnistui', err);
  }
}

// Rekisteröinti, vaatii voimassa olevan kutsun
router.post('/register', registerLimiter, async (req, res) => {
  try {
    // Body puuttuu kokonaan jos pyynnössä ei ole jsonia
    const { username, password, inviteCode } = req.body || {};

    // Kutsu tarkistetaan ensin, jottei vastaus kerro mitään käyttäjätunnuksista
    if (!onKelvollinenKutsukoodi(inviteCode)) {
      return res.status(403).json(KUTSUVIRHE);
    }

    const codeHash = tiivistaKutsukoodi(inviteCode);

    if (!await Invite.exists(avoinKutsu(codeHash))) {
      return res.status(403).json(KUTSUVIRHE);
    }

    if (!username || !password) {
      return res.status(400).json({ error: 'Käyttäjätunnus ja salasana vaaditaan' });
    }

    if (!isValidUsername(username)) {
      return res.status(400).json({ error: 'Käyttäjätunnus ei kelpaa, käytä 3-20 merkkiä' });
    }

    if (!isValidPassword(password)) {
      return res.status(400).json({ error: 'Salasanan tulee olla vähintään 8 merkkiä ja sisältää iso ja pieni kirjain sekä numero' });
    }

    // Tarkistetaan onko käyttäjätunnus jo varattu
    const existingUser = await User.findOne({ username });
    if (existingUser) {
      return res.status(409).json({ error: 'Käyttäjätunnus on jo käytössä' });
    }

    // Salasanan hashaus
    const passwordHash = await bcrypt.hash(password, BCRYPT_KIERROKSET);

    const newUser = new User({
      username,
      passwordHash,
      role: 'user'
    });

    // Varataan kutsu atomisesti, vain yksi samanaikaisista pyynnöistä onnistuu
    const kutsu = await Invite.findOneAndUpdate(
      avoinKutsu(codeHash),
      { $set: { usedAt: new Date() } }
    );

    if (!kutsu) {
      return res.status(403).json(KUTSUVIRHE);
    }

    // Kutsu vapautetaan vain jos itse tilin tallennus epäonnistuu
    try {
      await newUser.save();
    } catch (err) {
      await vapautaKutsu(kutsu._id);

      // Toinen pyyntö ehti varata saman tunnuksen tarkistuksen jälkeen
      if (err.code === 11000) {
        return res.status(409).json({ error: 'Käyttäjätunnus on jo käytössä' });
      }

      throw err;
    }

    // Kirjataan rekisteröinti lokiin
    await kirjaaLoki('register', newUser.username);

    return res.status(201).json({ message: 'Rekisteröinti onnistui' });
  } catch (err) {
    console.error('Rekisteröintivirhe', err);
    return res.status(500).json({ error: 'Palvelinvirhe' });
  }
});

// Kirjautuminen
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { username, password } = req.body || {};

    // Muu tyyppi kuin teksti hylätään ennen hakua ja vertailua
    if (
      typeof username !== 'string' ||
      typeof password !== 'string' ||
      !username ||
      !password
    ) {
      return res.status(400).json({ error: 'Käyttäjätunnus ja salasana vaaditaan' });
    }

    const user = await User.findOne({ username });

    // Vertailu tehdään myös ilman käyttäjää, jottei vastausaika tai virhe
    // paljasta onko käyttäjätunnus olemassa
    const passwordMatches = await bcrypt.compare(
      password,
      user ? user.passwordHash : VALETIIVISTE
    );

    if (!user || !passwordMatches) {
      return res.status(401).json({ error: 'Väärät tunnukset' });
    }

    asetaIstuntoEvaste(res, user);

    // Päivitetään viimeisin kirjautumisaika käyttämättömien tilien seurantaa varten
    user.lastLogin = new Date();
    await user.save();

    // Kirjataan kirjautuminen lokiin
    await kirjaaLoki('login', user.username);

    return res.status(200).json({
      message: 'Kirjautuminen onnistui',
      user: { username: user.username, role: user.role }
    });
  } catch (err) {
    console.error('Kirjautumisvirhe', err);
    return res.status(500).json({ error: 'Palvelinvirhe' });
  }
});

// Uloskirjautuminen
router.post('/logout', istuntoLimiter, async (req, res) => {
  // Yritetään lukea käyttäjä tokenista lokitusta varten
  const token = req.cookies.token;

  if (token) {
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(payload.userId).select('username').lean();

      if (user) {
        await kirjaaLoki('logout', user.username);
      }
    } catch (err) {
      // Vanhentunut tai virheellinen token, ei lokiteta mutta ei estetä uloskirjautumista
    }
  }

  // Evästeen poisto vaatii samat asetukset kuin sen luonti
  res.clearCookie('token', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    partitioned: process.env.NODE_ENV === 'production'
  });
  return res.status(200).json({ message: 'Uloskirjautuminen onnistui' });
});

// Palauttaa kirjautuneen käyttäjän tiedot
router.get('/me', istuntoLimiter, async (req, res) => {
  const token = req.cookies.token;

  if (!token) {
    return res.status(401).json({ error: 'Ei kirjautunut' });
  }

  let payload;

  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ error: 'Istunto on vanhentunut' });
  }

  try {
    const user = await User.findById(payload.userId).select('username role tokenVersion').lean();

    if (!user) {
      return res.status(401).json({ error: 'Käyttäjää ei löydy' });
    }

    if (!onVoimassaOlevaVersio(payload, user)) {
      return res.status(401).json({ error: 'Istunto on vanhentunut' });
    }

    return res.status(200).json({
      user: { username: user.username, role: user.role }
    });
  } catch (err) {
    console.error('Istunnon tarkistus epäonnistui', err);
    return res.status(500).json({ error: 'Palvelinvirhe' });
  }
});

module.exports = router;