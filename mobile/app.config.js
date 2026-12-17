const base = require('./app.json').expo;

module.exports = ({ config }) => ({
  ...base,
  ...config,
  extra: {
    ...base.extra,
    ...config.extra,
    apiUrl: process.env.EXPO_PUBLIC_API_URL || base.extra.apiUrl
  }
});
