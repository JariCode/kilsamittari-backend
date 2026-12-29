const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const router = express.Router();

const User = require('../models/User');
const WalkEntry = require('../models/WalkEntry');
const { asiakkaanAvain } = require('../utils/clientIp');
const { muotoilePaiva } = require('../utils/summary');

// Treenit tallennetaan enintään tämän kokoisissa erissä
const ERAN_KOKO = 500;

// Suurin sallittu matka yhdelle treenille, sama kuin käsin kirjattaessa
const MATKAN_YLARAJA = 500;

// Treenin alkuajan enimmäispituus merkkeinä
const ALKUAJAN_PITUUS = 64;

// Rajoitetaan tuontipyyntöjen tiheyttä, estää avaimen arvailun
const healthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: asiakkaanAvain,
  message: { error: 'Liian monta pyyntöä. Yritä myöhemmin uudelleen.' },
  standardHeaders: true,
  legacyHeaders: false
});

router.use(healthLimiter);

// Health-tuonti sallii suuremman rungon kuin muut reitit
const healthParser = express.json({ limit: '25mb' });

// Tarkistaa tuontiavaimen ja liittää käyttäjän tunnisteen pyyntöön
async function vaadiTuontiavain(req, res, next) {
  try {
    // Luetaan tuontiavain otsakkeesta
    const avain = req.headers['x-api-key'];

    if (!avain) {
      return res.status(401).json({ error: 'Tuontiavain puuttuu' });
    }

    // Hashataan saapuva avain ja etsitään täsmäävä käyttäjä
    const hash = crypto.createHash('sha256').update(avain).digest('hex');
    const user = await User.findOne({ importKeyHash: hash }).select('_id').lean();

    if (!user) {
      return res.status(401).json({ error: 'Virheellinen tuontiavain' });
    }

    req.tuojanId = user._id;
  } catch (err) {
    console.error('Tuontiavaimen tarkistus epäonnistui', err);
    return res.status(500).json({ error: 'Palvelinvirhe' });
  }

  return next();
}

// Poimii päivämäärän muodossa VVVV-KK-PP treenin alkuajasta
// Esim "2026-07-21 13:35:54 +0300" -> "2026-07-21"
// Otetaan päivä suoraan merkkijonosta, jotta aikavyöhyke säilyy oikein
function poimiPaiva(aikaleima) {
  if (typeof aikaleima !== 'string') {
    return null;
  }

  const osuma = aikaleima.match(/^(\d{4}-\d{2}-\d{2})/);
  return osuma ? osuma[1] : null;
}

// Kertoo onko päivä oikea kalenteripäivä, esim 2026-02-30 ei ole
function onKalenteripaiva(paiva) {
  const pvm = new Date(`${paiva}T00:00:00Z`);
  return !Number.isNaN(pvm.getTime()) && pvm.toISOString().slice(0, 10) === paiva;
}

// Kertoo onko treeni kävelytreeni jossa on matka
function onKavelytreeni(treeni) {
  // matka pitää olla olemassa ja suurempi kuin nolla
  const matka = treeni?.distance?.qty;

  if (typeof matka !== 'number' || matka <= 0) {
    return false;
  }

  // Yksikön pitää olla kilometrejä
  if (treeni.distance.units !== 'km') {
    return false;
  }

  // Nimi voi olla virheellisessä datassa muuta kuin tekstiä
  if (typeof treeni.name !== 'string') {
    return false;
  }

  // Nimessä pitää mainita kävely
  const nimi = treeni.name.toLowerCase();
  return nimi.includes('kävely') || nimi.includes('kavely') || nimi.includes('walk');
}

// Muuttaa treenin tallennettavaksi merkinnäksi, kelpaamattomasta palautuu null
function luoMerkinta(treeni, userId, viimeinenPaiva) {
  if (!onKavelytreeni(treeni)) {
    return null;
  }

  const paiva = poimiPaiva(treeni.start);

  // Menneitä päiviä ei rajata, jotta vanhatkin kävelyt voi tuoda
  if (
    !paiva ||
    treeni.start.length > ALKUAJAN_PITUUS ||
    !onKalenteripaiva(paiva) ||
    paiva > viimeinenPaiva
  ) {
    return null;
  }

  // Pyöristetään kahteen desimaaliin
  const kilometrit = Math.round(treeni.distance.qty * 100) / 100;

  if (!Number.isFinite(kilometrit) || kilometrit === 0 || kilometrit > MATKAN_YLARAJA) {
    return null;
  }

  // Treenin alkuaika toimii yksilöivänä tunnisteena
  return {
    userId,
    date: paiva,
    km: kilometrit,
    source: 'apple',
    externalId: treeni.start
  };
}

// Tallentaa erän ja palauttaa lisättyjen merkintöjen määrän
async function tallennaEra(era) {
  try {
    // Luodaan merkintä vain jos samaa externalId ei vielä ole
    const tulos = await WalkEntry.bulkWrite(
      era.map((merkinta) => ({
        updateOne: {
          filter: { userId: merkinta.userId, externalId: merkinta.externalId },
          update: { $setOnInsert: merkinta },
          upsert: true
        }
      })),
      { ordered: false }
    );

    return tulos.upsertedCount;
  } catch (err) {
    // Uniikki-indeksin törmäys tarkoittaa että treeni oli jo tallennettu
    // Erän muut merkinnät tallentuvat silti, koska järjestystä ei vaadita
    const virheet = [].concat(err.writeErrors ?? []);

    if (virheet.length > 0 && virheet.every((virhe) => virhe.code === 11000)) {
      return err.result.upsertedCount;
    }

    throw err;
  }
}

// Avain tarkistetaan ennen jäsennintä, jotta runkoa ei lueta ilman sitä
router.post('/', vaadiTuontiavain, healthParser, async (req, res) => {
  try {
    // Treenit löytyvät data.workouts-taulukosta
    const treenit = req.body?.data?.workouts;

    if (!Array.isArray(treenit)) {
      return res.status(400).json({ error: 'Treenidataa ei löytynyt' });
    }

    // Yksi päivä eteenpäin sallitaan, koska käyttäjän aikavyöhyke voi olla palvelinta edellä
    const huominen = new Date();
    huominen.setDate(huominen.getDate() + 1);
    const viimeinenPaiva = muotoilePaiva(huominen);

    let lisatty = 0;
    let ohitettu = 0;
    const merkinnat = [];

    for (const treeni of treenit) {
      const merkinta = luoMerkinta(treeni, req.tuojanId, viimeinenPaiva);

      if (merkinta) {
        merkinnat.push(merkinta);
      } else {
        ohitettu += 1;
      }
    }

    for (let i = 0; i < merkinnat.length; i += ERAN_KOKO) {
      const era = merkinnat.slice(i, i + ERAN_KOKO);
      const eranLisatyt = await tallennaEra(era);

      lisatty += eranLisatyt;
      ohitettu += era.length - eranLisatyt;
    }

    return res.status(200).json({
      success: true,
      lisatty,
      ohitettu
    });
  } catch (err) {
    console.error('Health-tuonti epäonnistui', err);
    return res.status(500).json({ error: 'Palvelinvirhe' });
  }
});

module.exports = router;
