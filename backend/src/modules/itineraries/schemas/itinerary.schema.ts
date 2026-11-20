import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { maxLength } from 'class-validator';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { Image, ImageSchema } from '../../../common/schemas/image.schema';
import {
  Moderation,
  ModerationSchema,
} from '../../../common/schemas/moderation.schema';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  CURRENCY_REGEX,
  LOCAL_TIME_REGEX,
  calendarDateValidator,
  integerValidator,
  maxArraySize,
  minArraySize,
} from '../../../common/schemas/schema.validators';
import {
  MAX_ACTIVITIES_PER_DAY,
  MAX_ACTIVITY_DESCRIPTION_LENGTH,
  MAX_ACTIVITY_TITLE_LENGTH,
  MAX_AMOUNT_MINOR,
  MAX_BUDGET_ENTRIES_PER_DAY,
  MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH,
  MAX_IMAGES_PER_ENTITY,
  MAX_ITINERARY_DAY_NOTES_LENGTH,
  MAX_ITINERARY_DAYS,
  MAX_ITINERARY_DESCRIPTION_LENGTH,
  MAX_ITINERARY_TITLE_LENGTH,
  MAX_LINKED_BOOKINGS,
  getBookingCurrency,
} from '../../../config/business.constants';
import {
  BudgetCategory,
  LinkedBookingType,
  TransportMode,
  Visibility,
} from '../itineraries.enums';

// ITN-10: an activity's optional cost.
@Schema({ _id: false })
export class ActivityCost {
  @Prop({
    type: Number,
    required: true,
    min: 0,
    max: MAX_AMOUNT_MINOR,
    validate: integerValidator,
  })
  amountMinor: number;

  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;
}

export const ActivityCostSchema = SchemaFactory.createForClass(ActivityCost);

// SERVICE-RULE: attractionId must be in the day's city.
@Schema()
export class Activity {
  _id: Types.ObjectId;

  @Prop({ type: String, required: true, maxlength: MAX_ACTIVITY_TITLE_LENGTH })
  title: string;

  @Prop({ type: String, maxlength: MAX_ACTIVITY_DESCRIPTION_LENGTH })
  description?: string;

  @Prop({ type: String, ref: 'Attraction', default: null })
  attractionId: string | null;

  @Prop({ type: String, default: null, match: LOCAL_TIME_REGEX })
  startTime: string | null;

  @Prop({ type: ActivityCostSchema, default: null })
  cost: ActivityCost | null;

  @Prop({
    type: [ImageSchema],
    default: [],
    validate: maxArraySize(MAX_IMAGES_PER_ENTITY),
  })
  images: Image[];
}

export const ActivitySchema = SchemaFactory.createForClass(Activity);

@Schema()
export class BudgetEntry {
  _id: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(BudgetCategory), required: true })
  category: BudgetCategory;

  @Prop({
    type: String,
    validate: {
      // Match the DTO's character count for strings with supplementary characters.
      validator: (value: string | null) =>
        value === null || maxLength(value, MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH),
      message: `{PATH} must be at most ${MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH} characters`,
    },
  })
  description?: string | null;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    max: MAX_AMOUNT_MINOR,
    validate: integerValidator,
  })
  amountMinor: number;

  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;
}

export const BudgetEntrySchema = SchemaFactory.createForClass(BudgetEntry);

// Do not store order, dayNumber or date; they are computed from the array position and startDate.
// SERVICE-RULE: cityId must be in one of countryIds.
@Schema()
export class ItineraryDay {
  _id: Types.ObjectId;

  @Prop({ type: String, ref: 'City', required: true })
  cityId: string;

  @Prop({ type: String, maxlength: MAX_ITINERARY_DAY_NOTES_LENGTH })
  notes?: string;

  @Prop({
    type: [ActivitySchema],
    default: [],
    validate: maxArraySize(MAX_ACTIVITIES_PER_DAY),
  })
  activities: Activity[];

  @Prop({
    type: [BudgetEntrySchema],
    default: [],
    validate: maxArraySize(MAX_BUDGET_ENTRIES_PER_DAY),
  })
  budgetEntries: BudgetEntry[];
}

export const ItineraryDaySchema = SchemaFactory.createForClass(ItineraryDay);

@Schema()
export class TransportCost {
  _id: Types.ObjectId;

  @Prop({ type: String, ref: 'City', required: true })
  fromCityId: string;

  @Prop({ type: String, ref: 'City', required: true })
  toCityId: string;

  // The day the trip is taken on. Optional here for older documents; the service requires it.
  // SERVICE-RULE: dayId must be the _id of one of the itinerary's days.
  @Prop({ type: MongooseSchema.Types.ObjectId })
  dayId?: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(TransportMode) })
  mode?: TransportMode;

  @Prop({ type: String })
  description?: string;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  amountMinor: number;

  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;
}

export const TransportCostSchema = SchemaFactory.createForClass(TransportCost);

TransportCostSchema.pre('validate', function () {
  if (this.fromCityId && this.fromCityId === this.toCityId) {
    this.invalidate('toCityId', 'toCityId must differ from fromCityId');
  }
});

// ITN-27: a booking of the owner's linked to the itinerary. No day is stored: the day is the
// one whose date matches the booking's (flight outbound departure, hotel check-in), computed on
// every read, so reordering days or changing the start date can't leave it on a wrong day.
// Owner only: never on the public view, never copied by a clone (ACC-11).
@Schema()
export class LinkedBooking {
  _id: Types.ObjectId;

  @Prop({
    type: String,
    enum: Object.values(LinkedBookingType),
    required: true,
  })
  bookingType: LinkedBookingType;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  bookingId: Types.ObjectId;

  @Prop({ type: Date, required: true })
  linkedAt: Date;
}

export const LinkedBookingSchema = SchemaFactory.createForClass(LinkedBooking);

@Schema({ _id: false })
export class ClonedFrom {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Itinerary',
    required: true,
  })
  itineraryId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  authorUserId: Types.ObjectId;

  @Prop({ type: String, required: true })
  authorName: string;

  @Prop({ type: String, required: true })
  title: string;

  @Prop({ type: Date, required: true })
  clonedAt: Date;
}

export const ClonedFromSchema = SchemaFactory.createForClass(ClonedFrom);

// SERVICE-RULE: subdocument routes use arrayFilters, which skip these validators, so they must enforce the same limits and always filter on ownerUserId. A non-owner gets 404.
// SERVICE-RULE: PATCH /days/reorder must receive a permutation of the existing day ids.
// SERVICE-RULE: removing a day must not leave a transportCost pointing at a city no longer in days.
// SERVICE-RULE: clone deep-copies with new _ids and new storageKeys, as PRIVATE, for PUBLIC itineraries owned by someone else.
@Schema({ timestamps: true, collection: 'itineraries', toJSON: baseToJSON })
export class Itinerary {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  ownerUserId: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
    maxlength: MAX_ITINERARY_TITLE_LENGTH,
  })
  title: string;

  @Prop({ type: String, maxlength: MAX_ITINERARY_DESCRIPTION_LENGTH })
  description?: string;

  @Prop({
    type: [{ type: String, ref: 'Country' }],
    required: true,
    validate: minArraySize(1),
  })
  countryIds: string[];

  @Prop({ type: String, required: true, validate: calendarDateValidator })
  startDate: string;

  @Prop({
    type: String,
    enum: Object.values(Visibility),
    required: true,
    default: Visibility.PRIVATE,
  })
  visibility: Visibility;

  @Prop({ type: Date, default: null })
  publishedAt: Date | null;

  @Prop({
    type: String,
    required: true,
    match: CURRENCY_REGEX,
    default: () => getBookingCurrency(), // TODO(VERIFY-1)
  })
  displayCurrency: string;

  @Prop({
    type: [ItineraryDaySchema],
    required: true,
    default: [],
    validate: maxArraySize(MAX_ITINERARY_DAYS),
  })
  days: ItineraryDay[];

  @Prop({ type: [TransportCostSchema], required: true, default: [] })
  transportCosts: TransportCost[];

  // SERVICE-RULE: linked through a conditional $push (the cap and "once per booking" are in the
  // filter, since $push skips these validators).
  @Prop({
    type: [LinkedBookingSchema],
    default: [],
    validate: maxArraySize(MAX_LINKED_BOOKINGS),
  })
  linkedBookings: LinkedBooking[];

  @Prop({ type: ClonedFromSchema, default: null })
  clonedFrom: ClonedFrom | null;

  // GEN-10: a hidden itinerary is left out of the public search and page and cannot be cloned;
  // its owner still sees it.
  @Prop({ type: ModerationSchema, required: true, default: () => ({}) })
  moderation: Moderation;
}

export type ItineraryDocument = HydratedDocument<Itinerary>;
export const ItinerarySchema = SchemaFactory.createForClass(Itinerary);

ItinerarySchema.pre('validate', function () {
  const dayCityIds = new Set(this.days.map((day) => day.cityId));

  this.transportCosts.forEach((cost, index) => {
    if (cost.fromCityId && !dayCityIds.has(cost.fromCityId)) {
      this.invalidate(
        `transportCosts.${index}.fromCityId`,
        'fromCityId must appear in days',
      );
    }
    if (cost.toCityId && !dayCityIds.has(cost.toCityId)) {
      this.invalidate(
        `transportCosts.${index}.toCityId`,
        'toCityId must appear in days',
      );
    }
  });
});

ItinerarySchema.index({ ownerUserId: 1, updatedAt: -1 });
ItinerarySchema.index({ visibility: 1, countryIds: 1, publishedAt: -1 });
ItinerarySchema.index({ title: 'text', description: 'text' });
ItinerarySchema.index({ 'days.activities._id': 1 });
ItinerarySchema.index({ 'days.budgetEntries._id': 1 });
ItinerarySchema.index({ 'transportCosts._id': 1 });
ItinerarySchema.index({ 'days._id': 1 });
