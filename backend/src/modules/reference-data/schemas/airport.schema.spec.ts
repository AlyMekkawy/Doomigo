import { airportToJSON } from './airport.schema';

describe('Airport Schema toJSON (FLT-02)', () => {
  it('consistently exposes id, iataCode, name, city, country, timeZone and deletes _id and __v', () => {
    const rawDoc = {
      _id: 'CAI',
      name: 'Cairo International Airport',
      cityId: 'cairo',
      countryCode: 'EG',
      timeZone: 'Africa/Cairo',
      __v: 0,
    };

    const transformed = airportToJSON.transform(null, { ...rawDoc });

    expect(transformed).toEqual({
      id: 'CAI',
      iataCode: 'CAI',
      name: 'Cairo International Airport',
      cityId: 'cairo',
      city: 'cairo',
      countryCode: 'EG',
      country: 'EG',
      timeZone: 'Africa/Cairo',
    });
    expect(transformed._id).toBeUndefined();
    expect(transformed.__v).toBeUndefined();
  });
});
