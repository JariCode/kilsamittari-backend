const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { onVoimassaOlevaVersio } = require('../utils/session');

// Tarkistaa evästeessä olevan tokenin ja liittää käyttäjätiedot pyyntöön
// Käyttäjä haetaan kannasta, jotta poistettu tili ja mitätöity istunto hylätään
async function vaadiKirjautuminen(req, res, next) {
  const token = req.cookies.token;

  if (!token) {
    return res.status(401).json({ error: 'Kirjautuminen vaaditaan' });
  }

  let payload;

  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ error: 'Istunto on vanhentunut' });
  }

  try {
    const user = await User.findById(payload.userId).select('role tokenVersion').lean();

    if (!user || !onVoimassaOlevaVersio(payload, user)) {
      return res.status(401).json({ error: 'Istunto on vanhentunut' });
    }

    // Rooli otetaan kannasta, koska tokenissa voi olla vanha rooli
    req.user = { userId: payload.userId, role: user.role };
  } catch (err) {
    console.error('Istunnon tarkistus epäonnistui', err);
    return res.status(500).json({ error: 'Palvelinvirhe' });
  }

  return next();
}

// Sallii pääsyn vain ylläpitäjälle
function vaadiAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Ei käyttöoikeutta' });
  }
  next();
}

// Varmistaa admin-roolin kannasta, koska tokenissa voi olla vanha rooli
// Hylkää myös poistetun käyttäjän, jonka token on yhä voimassa
async function vaadiAdminKannasta(req, res, next) {
  try {
    const user = await User.findById(req.user.userId).select('username role').lean();

    if (!user || user.role !== 'admin') {
      return res.status(403).json({ error: 'Ei käyttöoikeutta' });
    }

    // Nimi talteen lokitusta varten
    req.user.username = user.username;
  } catch (err) {
    console.error('Admin-roolin tarkistus epäonnistui', err);
    return res.status(500).json({ error: 'Palvelinvirhe' });
  }

  return next();
}

module.exports = { vaadiKirjautuminen, vaadiAdmin, vaadiAdminKannasta };