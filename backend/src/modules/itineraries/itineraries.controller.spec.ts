import { StreamableFile } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ItinerariesController } from './itineraries.controller';
import { ItineraryFlightTripType, Visibility } from './itineraries.enums';
import { ItinerariesService } from './itineraries.service';

describe('ItinerariesController', () => {
  let controller: ItinerariesController;
  const itinerariesService = {
    create: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    listMine: jest.fn(),
    getById: jest.fn(),
    searchGroupHotels: jest.fn(),
    searchFlights: jest.fn(),
    addDay: jest.fn(),
    updateDay: jest.fn(),
    removeDay: jest.fn(),
    reorderDays: jest.fn(),
    addActivity: jest.fn(),
    addBudgetEntry: jest.fn(),
    exportPdf: jest.fn(),
  };
  const user = { id: 'user-id', role: Role.TRAVELER, sessionId: 'session-id' };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ItinerariesController],
      providers: [{ provide: ItinerariesService, useValue: itinerariesService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(ItinerariesController);
  });

  it('creates for the signed-in user (ITN-01)', async () => {
    const dto = { title: 'Trip', countryIds: ['EG'], startDate: '2026-12-01' };
    const itinerary = { id: 'itinerary-id' };
    itinerariesService.create.mockResolvedValue(itinerary);

    await expect(controller.create(dto, user)).resolves.toBe(itinerary);
    expect(itinerariesService.create).toHaveBeenCalledWith('user-id', dto);
  });

  it('edits for the signed-in user (ITN-01)', async () => {
    const itinerary = { id: 'itinerary-id' };
    itinerariesService.update.mockResolvedValue(itinerary);

    await expect(controller.update('itinerary-id', { title: 'New' }, user)).resolves.toBe(itinerary);
    expect(itinerariesService.update).toHaveBeenCalledWith('user-id', 'itinerary-id', { title: 'New' });
  });

  it('rejects an edit with no fields', () => {
    expect(() => controller.update('itinerary-id', {}, user)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'VALIDATION_FAILED', details: { body: expect.any(Array) } }),
      }),
    );
    expect(itinerariesService.update).not.toHaveBeenCalled();
  });

  it('accepts an edit that only changes the visibility (ITN-20)', async () => {
    const itinerary = { id: 'itinerary-id' };
    itinerariesService.update.mockResolvedValue(itinerary);

    await expect(
      controller.update(
        'itinerary-id',
        { visibility: Visibility.PUBLIC },
        user,
      ),
    ).resolves.toBe(itinerary);
    expect(itinerariesService.update).toHaveBeenCalledWith(
      'user-id',
      'itinerary-id',
      {
        visibility: Visibility.PUBLIC,
      },
    );
  });

  it('deletes for the signed-in user (ITN-01)', async () => {
    itinerariesService.remove.mockResolvedValue(undefined);

    await controller.remove('itinerary-id', user);

    expect(itinerariesService.remove).toHaveBeenCalledWith('user-id', 'itinerary-id');
  });

  it("lists the signed-in user's itineraries (ITN-03)", async () => {
    const page = { items: [], page: 2, limit: 5, total: 0 };
    itinerariesService.listMine.mockResolvedValue(page);

    await expect(controller.list({ page: 2, limit: 5 }, user)).resolves.toBe(page);
    expect(itinerariesService.listMine).toHaveBeenCalledWith('user-id', { page: 2, limit: 5 });
  });

  it('opens one itinerary for the signed-in user (ITN-03)', async () => {
    const detail = { id: 'itinerary-id' };
    itinerariesService.getById.mockResolvedValue(detail);

    await expect(controller.getById('itinerary-id', user)).resolves.toBe(detail);
    expect(itinerariesService.getById).toHaveBeenCalledWith('user-id', 'itinerary-id');
  });

  it('adds a day for the signed-in user (ITN-05)', async () => {
    const detail = { id: 'itinerary-id' };
    itinerariesService.addDay.mockResolvedValue(detail);

    await expect(controller.addDay('itinerary-id', { cityId: 'cairo' }, user)).resolves.toBe(detail);
    expect(itinerariesService.addDay).toHaveBeenCalledWith('user-id', 'itinerary-id', { cityId: 'cairo' });
  });

  it("edits a day's city or notes for the signed-in user (ITN-05)", async () => {
    const detail = { id: 'itinerary-id' };
    itinerariesService.updateDay.mockResolvedValue(detail);

    await expect(
      controller.updateDay('itinerary-id', 'day-id', { notes: 'Museum' }, user),
    ).resolves.toBe(detail);
    expect(itinerariesService.updateDay).toHaveBeenCalledWith(
      'user-id',
      'itinerary-id',
      'day-id',
      { notes: 'Museum' },
    );
  });

  it('rejects a day edit with no fields', () => {
    expect(() => controller.updateDay('itinerary-id', 'day-id', {}, user)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'VALIDATION_FAILED', details: { body: expect.any(Array) } }),
      }),
    );
    expect(itinerariesService.updateDay).not.toHaveBeenCalled();
  });

  it('deletes a day for the signed-in user (ITN-07)', async () => {
    const detail = { id: 'itinerary-id' };
    itinerariesService.removeDay.mockResolvedValue(detail);

    await expect(controller.removeDay('itinerary-id', 'day-id', user)).resolves.toBe(detail);
    expect(itinerariesService.removeDay).toHaveBeenCalledWith('user-id', 'itinerary-id', 'day-id');
  });

  it('reorders days for the signed-in user (ITN-08)', async () => {
    const detail = { id: 'itinerary-id' };
    const dto = { dayIds: ['b', 'a'] };
    itinerariesService.reorderDays.mockResolvedValue(detail);

    await expect(controller.reorderDays('itinerary-id', dto, user)).resolves.toBe(detail);
    expect(itinerariesService.reorderDays).toHaveBeenCalledWith('user-id', 'itinerary-id', dto);
  });

  it('adds an activity to a day for the signed-in user (ITN-10)', async () => {
    const detail = { id: 'itinerary-id' };
    const dto = { title: 'Giza Pyramids' };
    itinerariesService.addActivity.mockResolvedValue(detail);

    await expect(controller.addActivity('itinerary-id', 'day-id', dto, user)).resolves.toBe(detail);
    expect(itinerariesService.addActivity).toHaveBeenCalledWith('user-id', 'itinerary-id', 'day-id', dto);
  });

  it("searches hotels for the signed-in user's city group (ITN-25)", async () => {
    const query = { fromDay: 1, guests: 2, rooms: 1, page: 1, limit: 10 };
    const result = { items: [] };
    itinerariesService.searchGroupHotels.mockResolvedValue(result);

    await expect(
      controller.searchHotels('itinerary-id', query, user),
    ).resolves.toBe(result);
    expect(itinerariesService.searchGroupHotels).toHaveBeenCalledWith(
      'user-id',
      'itinerary-id',
      query,
    );
  });

  it("exports the signed-in user's itinerary as an inline PDF (ITN-28)", async () => {
    const pdf = Buffer.from('%PDF-1.3 test');
    itinerariesService.exportPdf.mockResolvedValue({ fileName: 'cairo-trip.pdf', pdf });

    const file = await controller.exportPdf('itinerary-id', user);

    expect(itinerariesService.exportPdf).toHaveBeenCalledWith('user-id', 'itinerary-id');
    expect(file).toBeInstanceOf(StreamableFile);
    expect(file.getHeaders()).toEqual({
      type: 'application/pdf',
      disposition: 'inline; filename="cairo-trip.pdf"',
      length: pdf.length,
    });
  });

  it("searches flights to the itinerary's first city for the signed-in user (ITN-26)", async () => {
    const found = { tripType: 'ONE_WAY', results: { items: [], page: 1, limit: 10, total: 0 } };
    const query = {
      tripType: ItineraryFlightTripType.ONE_WAY,
      originAirportId: 'LHR',
      adults: 1,
      children: 0,
      infants: 0,
      page: 1,
      limit: 10,
    };
    itinerariesService.searchFlights.mockResolvedValue(found);

    await expect(controller.searchFlights('itinerary-id', query, user)).resolves.toBe(found);
    expect(itinerariesService.searchFlights).toHaveBeenCalledWith('user-id', 'itinerary-id', query);
  });

  it('adds a budget entry to a day for the signed-in user (ITN-14)', async () => {
    const detail = { id: 'itinerary-id' };
    const dto = { category: 'FOOD' as const, amountMinor: 30000, currency: 'EGP' };
    itinerariesService.addBudgetEntry.mockResolvedValue(detail);

    await expect(controller.addBudgetEntry('itinerary-id', 'day-id', dto, user)).resolves.toBe(detail);
    expect(itinerariesService.addBudgetEntry).toHaveBeenCalledWith(
      'user-id',
      'itinerary-id',
      'day-id',
      dto,
    );
  });
});
