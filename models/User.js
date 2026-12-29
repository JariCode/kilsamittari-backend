const mongoose = require('mongoose');

// Käyttäjän tietorakenne
const userSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true,
    unique: true,
    trim: true
  },
  passwordHash: {
    type: String,
    required: true
  },
  role: {
    type: String,
    enum: ['user', 'admin'],
    default: 'user'
  },
  // Istuntojen versio, kasvatus kirjaa ulos kaikki aiemmin luodut istunnot
  tokenVersion: {
    type: Number,
    default: 0
  },
  // Apple Health -tuontiavaimen sha-256 hash, haettavissa suoraan
  importKeyHash: {
    type: String,
    default: null
  },
  // Viimeisin kirjautumisaika, päivittyy jokaisella kirjautumisella
  // Käytetään käyttämättömien tilien tunnistamiseen ylläpidossa
  lastLogin: {
    type: Date,
    default: null
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.model('User', userSchema);