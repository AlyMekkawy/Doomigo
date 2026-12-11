// The e2e suites were written against a USD booking currency and seed only a few countries, so
// they pin it here: they test booking rules, not the product's default (EGP, business.constants.ts).
process.env.BOOKING_CURRENCY ??= 'USD';
