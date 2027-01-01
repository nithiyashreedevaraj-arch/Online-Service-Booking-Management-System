const { Schema, model } = require('mongoose');
const ref = (r) => ({ type: Schema.Types.ObjectId, ref: r, required: true });
const str = { type: String, required: true, trim: true, maxlength: 500 };
const STATUSES = ['Pending', 'Accepted', 'Rejected', 'In Progress', 'Completed', 'Cancelled'];
exports.STATUSES = STATUSES;
exports.User = model('User', new Schema({
  name: str, email: { ...str, unique: true, lowercase: true }, password: { type: String, required: true },
  phone: String, address: String,
  role: { type: String, enum: ['customer', 'provider', 'admin'], default: 'customer' },
  approval: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'approved' },
  blocked: { type: Boolean, default: false }
}, { timestamps: true }));
exports.Category = model('Category', new Schema({ name: { ...str, unique: true } }));
exports.Service = model('Service', new Schema({
  provider: ref('User'), category: ref('Category'), name: str, description: str,
  price: { type: Number, required: true, min: 0 }, active: { type: Boolean, default: true }
}));
exports.Booking = model('Booking', new Schema({
  customer: ref('User'), provider: ref('User'), service: ref('Service'),
  serviceName: String, price: Number, date: str, time: str, address: str,
  status: { type: String, enum: STATUSES, default: 'Pending' },
  rating: { type: Number, min: 1, max: 5 }, review: { type: String, maxlength: 500 }
}, { timestamps: true }));
