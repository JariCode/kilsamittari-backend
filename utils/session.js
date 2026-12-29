const jwt = require('jsonwebtoken');

// Tokenin voimassaolo haetaan envistä, oletus 7 päivää
const TOKEN_VOIMASSAOLO = process.env.JWT_EXPIRES_IN || '7d';

// Evästeen maxAge millisekunteina, oletus 7 päivää
const EVASTE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

// Luo käyttäjälle tokenin ja asettaa sen httpOnly-evästeeseen
// Lax riittää, koska frontend ja backend ovat samaa sivustoa (jaricode.fi)
function asetaIstuntoEvaste(res, user) {
  const token = jwt.sign(
    { userId: user._id, role: user.role, tokenVersion: user.tokenVersion ?? 0 },
    process.env.JWT_SECRET,
    { expiresIn: TOKEN_VOIMASSAOLO }
  );

  res.cookie('token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    partitioned: process.env.NODE_ENV === 'production',
    maxAge: EVASTE_MAX_AGE
  });
}

// Kertoo, vastaako tokenin versio käyttäjän nykyistä versiota
// Puuttuva versio on nolla, jotta ennen versiointia luodut istunnot säilyvät
function onVoimassaOlevaVersio(payload, user) {
  return (payload.tokenVersion ?? 0) === (user.tokenVersion ?? 0);
}

module.exports = { asetaIstuntoEvaste, onVoimassaOlevaVersio };
