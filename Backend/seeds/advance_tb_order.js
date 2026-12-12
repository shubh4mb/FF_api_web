import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

import Order from '../src/models/order.model.js';
import DeliveryRider from '../src/models/deliveryRider.model.js';

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    console.error('MONGODB_URI is not set in Backend/.env');
    process.exit(1);
  }
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--force')) {
    console.error('Refusing to run when NODE_ENV=production without --force');
    process.exit(1);
  }

  await mongoose.connect(uri);

  const targetId = process.argv[2];
  const order = targetId
    ? await Order.findById(targetId)
    : await Order.findOne({ paymentStatus: 'delivery_fee_paid' }).sort({ createdAt: -1 });

  if (!order) {
    console.error('No eligible Try & Buy order found with paymentStatus=delivery_fee_paid.');
    process.exit(1);
  }

  const rider = await DeliveryRider.findOne({}).sort({ createdAt: -1 });
  const now = new Date();
  const start = new Date(now.getTime() - 3 * 60 * 1000);

  order.orderStatus = 'try_phase';
  order.customerDeliveryStatus = 'try_your_fits';
  order.deliveryRiderStatus = 'try_phase';
  if (rider && !order.deliveryRiderId) {
    order.deliveryRiderId = rider._id;
  }
  order.trialPhaseStart = order.trialPhaseStart || start;
  order.trialPhaseEnd = now;
  order.trialPhaseDuration = 3;
  order.photoVerified = true;
  order.otp = null;

  for (const item of order.items || []) {
    if (item.status !== 'out_of_stock' && item.tryStatus === 'pending') {
      item.tryStatus = 'accepted';
    }
  }

  await order.save();

  console.log(`✅ Order ${order._id} advanced to Stage 3 (Trial Verified — ready for Final Payment in app):`);
  console.log(`   orderStatus=${order.orderStatus}, paymentStatus=${order.paymentStatus}, photoVerified=${order.photoVerified}`);
  console.log('   Pull-to-refresh or reopen Order Tracking in the app to pay final amount.');

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('❌ Error advancing order:', err);
  process.exit(1);
});
