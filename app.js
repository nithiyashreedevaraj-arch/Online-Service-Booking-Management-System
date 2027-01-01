require('dotenv').config();
const express = require('express'), session = require('express-session'), MongoStore = require('connect-mongo');
const mongoose = require('mongoose'), bcrypt = require('bcryptjs'), crypto = require('crypto');
const { User, Category, Service, Booking, STATUSES } = require('./models');
const { MONGO_URI, SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, NODE_ENV } = process.env;
if (!MONGO_URI || !SESSION_SECRET) throw new Error('Set MONGO_URI and SESSION_SECRET in .env');

const app = express();
app.set('view engine', 'ejs');
app.set('trust proxy', 1);
app.use(express.static('public'), express.urlencoded({ extended: false }));
app.use(session({ secret: SESSION_SECRET, resave: false, saveUninitialized: false,
  store: MongoStore.create({ mongoUrl: MONGO_URI }),
  cookie: { httpOnly: true, sameSite: 'lax', secure: NODE_ENV === 'production', maxAge: 86400000 } }));

// current user + CSRF protection
app.use(async (req, res, next) => {
  req.body ||= {};
  req.session.csrf ||= crypto.randomBytes(24).toString('hex');
  if (req.method === 'POST' && req.body._csrf !== req.session.csrf) return res.status(403).render('message', { text: 'Form expired. Go back and reload.' });
  req.user = req.session.uid ? await User.findById(req.session.uid) : null;
  if (req.user?.blocked) req.user = null;
  Object.assign(res.locals, { user: req.user, csrf: req.session.csrf, STATUSES });
  next();
});
const only = (role) => (req, res, next) => {
  if (!req.user) return res.redirect('/login');
  if (req.user.role !== role) return res.status(403).render('message', { text: 'Access denied.' });
  next();
};
const fail = (res, text, code = 400) => res.status(code).render('message', { text });
const text = (v) => String(v || '').trim();
const visibleProviders = () => User.find({ role: 'provider', approval: 'approved', blocked: false }).distinct('_id');

// ---------- public ----------
app.get('/', async (req, res) => {
  const q = text(req.query.q), category = text(req.query.category);
  const filter = { active: true, provider: { $in: await visibleProviders() } };
  if (mongoose.isValidObjectId(category)) filter.category = category;
  if (q) filter.name = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  res.render('home', { q, category, categories: await Category.find().sort('name'),
    services: await Service.find(filter).populate('category provider', 'name') });
});
app.get('/services/:id', async (req, res) => {
  const s = await Service.findOne({ _id: req.params.id, active: true, provider: { $in: await visibleProviders() } }).populate('category provider', 'name');
  if (!s) return fail(res, 'Service not found.', 404);
  const reviews = await Booking.find({ provider: s.provider._id, rating: { $exists: true } }).populate('customer', 'name').sort('-updatedAt');
  const avg = reviews.length ? (reviews.reduce((a, r) => a + r.rating, 0) / reviews.length).toFixed(1) : null;
  res.render('service', { s, reviews, avg, today: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) });
});

// ---------- auth ----------
const signIn = (req, res, u) => req.session.regenerate((err) => {
  if (err) return fail(res, 'Could not sign in.', 500);
  req.session.uid = u.id;
  res.redirect(u.role === 'customer' ? '/bookings' : '/' + u.role);
});
app.get(['/login', '/register'], (req, res) => res.render('auth', { mode: req.path.slice(1) }));
app.post('/register', async (req, res) => {
  const name = text(req.body.name), email = text(req.body.email).toLowerCase(), password = String(req.body.password || '');
  const role = req.body.role === 'provider' ? 'provider' : 'customer';
  if (!name || !email.includes('@') || password.length < 8) return fail(res, 'Enter a name, valid email and 8+ character password.');
  if (await User.exists({ email })) return fail(res, 'Email already registered.');
  const u = await User.create({ name, email, role, password: await bcrypt.hash(password, 12), approval: role === 'provider' ? 'pending' : 'approved' });
  signIn(req, res, u);
});
app.post('/login', async (req, res) => {
  const u = await User.findOne({ email: text(req.body.email).toLowerCase() });
  if (!u || u.blocked || !(await bcrypt.compare(String(req.body.password || ''), u.password))) return fail(res, 'Invalid login.', 401);
  signIn(req, res, u);
});
app.post('/logout', (req, res) => req.session.destroy(() => res.redirect('/')));
app.get('/profile', (req, res) => req.user ? res.render('profile') : res.redirect('/login'));
app.post('/profile', async (req, res) => {
  if (!req.user) return res.redirect('/login');
  Object.assign(req.user, { name: text(req.body.name) || req.user.name, phone: text(req.body.phone), address: text(req.body.address) });
  await req.user.save();
  res.redirect('/profile');
});

// ---------- customer ----------
app.post('/services/:id/book', only('customer'), async (req, res) => {
  const s = await Service.findOne({ _id: req.params.id, active: true, provider: { $in: await visibleProviders() } });
  const date = text(req.body.date), time = text(req.body.time), address = text(req.body.address);
  const when = new Date(`${date}T${time}:00+05:30`);
  if (!s || !address || !(when > new Date())) return fail(res, 'Choose a future date and time, and enter an address.');
  await Booking.create({ customer: req.user._id, provider: s.provider, service: s._id, serviceName: s.name, price: s.price, date, time, address });
  res.redirect('/bookings');
});
app.get('/bookings', only('customer'), async (req, res) =>
  res.render('bookings', { bookings: await Booking.find({ customer: req.user._id }).populate('provider', 'name').sort('-createdAt') }));
app.post('/bookings/:id/cancel', only('customer'), async (req, res) => {
  await Booking.updateOne({ _id: req.params.id, customer: req.user._id, status: { $in: ['Pending', 'Accepted'] } }, { status: 'Cancelled' });
  res.redirect('/bookings');
});
app.post('/bookings/:id/review', only('customer'), async (req, res) => {
  const rating = Number(req.body.rating);
  if (![1, 2, 3, 4, 5].includes(rating)) return fail(res, 'Rating must be 1 to 5.');
  await Booking.updateOne({ _id: req.params.id, customer: req.user._id, status: 'Completed', rating: { $exists: false } },
    { rating, review: text(req.body.review).slice(0, 500) });
  res.redirect('/bookings');
});
app.get('/bookings/:id/invoice', async (req, res) => {
  if (!req.user) return res.redirect('/login');
  const b = await Booking.findById(req.params.id).populate('customer provider', 'name email');
  const allowed = b && (req.user.role === 'admin' || [b.customer?.id, b.provider?.id].includes(req.user.id));
  if (!allowed) return fail(res, 'Invoice not found.', 404);
  res.render('invoice', { b });
});

// ---------- provider ----------
app.get('/provider', only('provider'), async (req, res) => res.render('provider', {
  categories: await Category.find().sort('name'),
  services: await Service.find({ provider: req.user._id, active: true }),
  bookings: await Booking.find({ provider: req.user._id }).populate('customer', 'name phone').sort('-createdAt') }));
app.post('/provider/services{/:id}', only('provider'), async (req, res) => {
  if (req.user.approval !== 'approved') return fail(res, 'Your account is not approved yet.', 403);
  const data = { name: text(req.body.name), description: text(req.body.description), price: Number(req.body.price), category: req.body.category };
  if (!data.name || !data.description || !(data.price >= 0) || !(await Category.findById(data.category))) return fail(res, 'Fill in every field correctly.');
  if (req.params.id) await Service.updateOne({ _id: req.params.id, provider: req.user._id }, data, { runValidators: true });
  else await Service.create({ ...data, provider: req.user._id });
  res.redirect('/provider');
});
app.post('/provider/remove/:id', only('provider'), async (req, res) => {
  await Service.updateOne({ _id: req.params.id, provider: req.user._id }, { active: false });
  res.redirect('/provider');
});
const NEXT = { Pending: ['Accepted', 'Rejected'], Accepted: ['In Progress'], 'In Progress': ['Completed'] };
app.locals.NEXT = NEXT;
app.post('/provider/bookings/:id', only('provider'), async (req, res) => {
  if (req.user.approval !== 'approved') return fail(res, 'Your account is not approved.', 403);
  const b = await Booking.findOne({ _id: req.params.id, provider: req.user._id });
  if (!b || !NEXT[b.status]?.includes(req.body.status)) return fail(res, 'That status change is not allowed.');
  b.status = req.body.status;
  await b.save();
  res.redirect('/provider');
});

// ---------- admin ----------
app.use('/admin', only('admin'));
app.get('/admin', async (req, res) => res.render('admin', {
  users: await User.find({ role: { $ne: 'admin' } }).sort('role name'),
  categories: await Category.find().sort('name'),
  services: await Service.countDocuments({ active: true }),
  bookings: await Booking.find().populate('customer provider', 'name').sort('-createdAt') }));
app.post('/admin/users/:id', async (req, res) => {
  const changes = { block: { blocked: true }, unblock: { blocked: false }, approve: { approval: 'approved' }, reject: { approval: 'rejected' } }[req.body.action];
  if (changes) await User.updateOne({ _id: req.params.id, role: { $ne: 'admin' } }, changes);
  res.redirect('/admin');
});
app.post('/admin/categories{/:id}', async (req, res) => {
  const name = text(req.body.name), { id } = req.params;
  if (req.body.action === 'delete') {
    if (await Service.exists({ category: id, active: true })) return fail(res, 'Category still has services.');
    await Category.deleteOne({ _id: id });
  } else {
    if (!name || await Category.exists({ name, _id: { $ne: id || null } })) return fail(res, 'Enter a new, unique name.');
    if (id) await Category.updateOne({ _id: id }, { name });
    else await Category.create({ name });
  }
  res.redirect('/admin');
});
app.post('/admin/bookings/:id', async (req, res) => {
  if (STATUSES.includes(req.body.status)) await Booking.updateOne({ _id: req.params.id }, { status: req.body.status });
  res.redirect('/admin');
});

app.use((req, res) => fail(res, 'Page not found.', 404));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send('Something went wrong.');
});

mongoose.connect(MONGO_URI).then(async () => {
  if (ADMIN_EMAIL && ADMIN_PASSWORD && !(await User.exists({ role: 'admin' })))
    await User.create({ name: 'Admin', email: ADMIN_EMAIL, role: 'admin', password: await bcrypt.hash(ADMIN_PASSWORD, 12) });
  if (!(await Category.countDocuments()))
    await Category.insertMany(['Plumbing', 'Electrical', 'AC Repair', 'Cleaning', 'Painting', 'Computer Repair'].map((name) => ({ name })));
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Running on http://localhost:${port}`));
}).catch((e) => { console.error(e); process.exit(1); });
