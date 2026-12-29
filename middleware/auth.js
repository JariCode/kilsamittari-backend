const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Tarkistaa evästeessä olevan tokenin ja liittää käyttäjätiedot pyyntöön
function vaadiKirjautuminen(req, res, next) {
  const token = req.cookies.token;

  if (!token) {
    return res.status(401).json({ error: 'Kirjautuminen vaaditaan' });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = { userId: payload.userId, role: payload.role };
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Istunto on vanhentunut' });
  }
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