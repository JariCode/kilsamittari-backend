const mongoose = require('mongoose');

// Rekisteröintikutsu, kertakäyttöinen
const inviteSchema = new mongoose.Schema({
  // Kutsukoodin sha-256 hash, selkokielistä koodia ei tallenneta
  codeHash: {
    type: String,
    required: true,
    unique: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  expiresAt: {
    type: Date,
    required: true
  },
  // Käyttöaika, null niin kauan kuin kutsu on käyttämättä
  usedAt: {
    type: Date,
    default: null
  }
});

// Kutsut poistuvat automaattisesti 30 päivän kuluttua vanhenemisesta
// 2592000 sekuntia on 30 päivää
inviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 2592000 });

module.exports =mongoose.model('Invite', inviteSchema);
