import PDFDocument from 'pdfkit';

/**
 * Generates a PDF receipt for a merchant registration fee payment.
 * @param {Object} data
 * @param {string} data.shopName
 * @param {string} data.merchantEmail
 * @param {number} data.amount
 * @param {string} data.paymentId
 * @param {Date} data.date
 * @returns {Promise<Buffer>}
 */
export const generateReceiptPDF = (data) => {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50 });
      const buffers = [];

      doc.on('data', (chunk) => buffers.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(buffers)));

      // Header
      doc
        .fontSize(24)
        .font('Helvetica-Bold')
        .text('Flashfits', { align: 'center' })
        .moveDown(0.5);

      doc
        .fontSize(12)
        .font('Helvetica')
        .text('Payment Receipt', { align: 'center' })
        .moveDown(2);

      // Separator
      doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke().moveDown(1);

      // Date & Receipt Info
      doc
        .fontSize(10)
        .text(`Date: ${new Date(data.date).toLocaleDateString()}`)
        .text(`Payment ID: ${data.paymentId}`)
        .moveDown(1);

      // Merchant Info
      doc
        .fontSize(12)
        .font('Helvetica-Bold')
        .text('Billed To:')
        .font('Helvetica')
        .text(`Shop Name: ${data.shopName}`)
        .text(`Email: ${data.merchantEmail}`)
        .moveDown(2);

      // Table Header
      const tableTop = doc.y;
      doc.font('Helvetica-Bold');
      doc.text('Description', 50, tableTop);
      doc.text('Amount', 450, tableTop, { width: 100, align: 'right' });
      doc.moveDown(0.5);
      
      // Separator
      doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke().moveDown(0.5);

      // Table Content
      const itemTop = doc.y;
      doc.font('Helvetica');
      doc.text('Merchant Registration Fee', 50, itemTop);
      doc.text(`Rs. ${data.amount}`, 450, itemTop, { width: 100, align: 'right' });
      doc.moveDown(1);

      // Separator
      doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke().moveDown(1);

      // Total
      const totalTop = doc.y;
      doc.font('Helvetica-Bold');
      doc.text('Total Paid:', 50, totalTop);
      doc.text(`Rs. ${data.amount}`, 450, totalTop, { width: 100, align: 'right' });

      // Footer
      doc
        .moveDown(4)
        .fontSize(10)
        .font('Helvetica')
        .text('Thank you for choosing Flashfits!', { align: 'center', color: 'gray' });

      doc.end();
    } catch (error) {
      reject(error);
    }
  });
};

/**
 * Generates a customer order tax/payment invoice PDF.
 * @param {Object} invoiceData - Output of buildCustomerInvoiceData()
 * @returns {Promise<Buffer>}
 */
export const generateCustomerInvoicePDF = (invoiceData) => {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 45 });
      const buffers = [];

      doc.on('data', (chunk) => buffers.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(buffers)));
      doc.on('error', (err) => reject(err));

      const pageLeft = 45;
      const pageRight = 550;
      const contentWidth = pageRight - pageLeft;

      // ── Header Banner ──
      doc
        .fontSize(22)
        .font('Helvetica-Bold')
        .fillColor('#111111')
        .text('FlashFits', pageLeft, 45);

      doc
        .fontSize(9)
        .font('Helvetica')
        .fillColor('#555555')
        .text('Doorstep Try & Buy Fashion', pageLeft, 71);

      doc
        .fontSize(18)
        .font('Helvetica-Bold')
        .fillColor('#111111')
        .text('INVOICE', 350, 45, { width: 200, align: 'right' });

      doc
        .fontSize(9)
        .font('Helvetica')
        .fillColor('#555555')
        .text(`Invoice #: ${invoiceData.invoiceNumber}`, 350, 68, { width: 200, align: 'right' })
        .text(`Date: ${invoiceData.invoiceDate}`, 350, 81, { width: 200, align: 'right' });

      // Divider
      doc.moveTo(pageLeft, 102).lineTo(pageRight, 102).strokeColor('#DDDDDD').lineWidth(1).stroke();

      // ── Two-Column Info: Billed To & Order Details ──
      const infoTop = 116;

      // Left Column: Billed To
      doc
        .fontSize(9)
        .font('Helvetica-Bold')
        .fillColor('#777777')
        .text('BILLED TO', pageLeft, infoTop);

      doc
        .fontSize(10.5)
        .font('Helvetica-Bold')
        .fillColor('#111111')
        .text(invoiceData.customer?.name || 'Customer', pageLeft, infoTop + 14, { width: 245 });

      let leftY = doc.y + 2;
      doc.fontSize(9).font('Helvetica').fillColor('#333333');
      if (invoiceData.customer?.phone) {
        doc.text(`Phone: ${invoiceData.customer.phone}`, pageLeft, leftY, { width: 245 });
        leftY = doc.y + 2;
      }
      if (invoiceData.customer?.email) {
        doc.text(`Email: ${invoiceData.customer.email}`, pageLeft, leftY, { width: 245 });
        leftY = doc.y + 2;
      }
      if (invoiceData.customer?.address) {
        doc.text(invoiceData.customer.address, pageLeft, leftY, { width: 245 });
        leftY = doc.y + 2;
      }

      // Right Column: Order & Payment Details
      const rightColX = 320;
      doc
        .fontSize(9)
        .font('Helvetica-Bold')
        .fillColor('#777777')
        .text('ORDER DETAILS', rightColX, infoTop);

      doc
        .fontSize(9)
        .font('Helvetica')
        .fillColor('#333333')
        .text(`Order ID: #${invoiceData.shortOrderId}`, rightColX, infoTop + 14, { width: 230 })
        .text(`Order Type: ${invoiceData.orderType}`, rightColX, doc.y + 2, { width: 230 })
        .text(`Fulfilled By: ${invoiceData.sellerName}`, rightColX, doc.y + 2, { width: 230 })
        .text(`Payment Method: ${invoiceData.paymentMethod}`, rightColX, doc.y + 2, { width: 230 })
        .text(`Payment Status: ${invoiceData.paymentStatus}`, rightColX, doc.y + 2, { width: 230 });

      if (invoiceData.paymentReference) {
        doc.text(`Payment Ref: ${invoiceData.paymentReference}`, rightColX, doc.y + 2, { width: 230 });
      }
      const rightY = doc.y + 2;

      let y = Math.max(leftY, rightY) + 18;

      // ── Items Table Header ──
      const drawTableHeader = (topY) => {
        doc.rect(pageLeft, topY, contentWidth, 22).fill('#F4F4F5');
        doc
          .fontSize(9)
          .font('Helvetica-Bold')
          .fillColor('#111111')
          .text('ITEM', pageLeft + 8, topY + 6, { width: 250 })
          .text('QTY', 310, topY + 6, { width: 50, align: 'center' })
          .text('UNIT PRICE', 370, topY + 6, { width: 85, align: 'right' })
          .text('TOTAL', 460, topY + 6, { width: 82, align: 'right' });
        return topY + 26;
      };

      y = drawTableHeader(y);

      const items = Array.isArray(invoiceData.items) ? invoiceData.items : [];
      if (items.length === 0) {
        doc
          .fontSize(9.5)
          .font('Helvetica-Oblique')
          .fillColor('#666666')
          .text('No items kept (all items returned). Service charges apply below.', pageLeft + 8, y + 4, {
            width: contentWidth - 16,
          });
        y = doc.y + 12;
      } else {
        for (const item of items) {
          if (y > 720) {
            doc.addPage();
            y = drawTableHeader(45);
          }

          const itemLabel = item.size ? `${item.name} (Size: ${item.size})` : item.name;
          const rowStartY = y;

          doc
            .fontSize(9.5)
            .font('Helvetica')
            .fillColor('#111111')
            .text(itemLabel, pageLeft + 8, rowStartY, { width: 250 });

          const rowBottomY = Math.max(doc.y, rowStartY + 14);

          doc
            .text(String(item.quantity), 310, rowStartY, { width: 50, align: 'center' })
            .text(`Rs. ${item.unitPrice}`, 370, rowStartY, { width: 85, align: 'right' })
            .text(`Rs. ${item.lineTotal}`, 460, rowStartY, { width: 82, align: 'right' });

          y = rowBottomY + 6;
          doc.moveTo(pageLeft, y).lineTo(pageRight, y).strokeColor('#EEEEEE').lineWidth(0.75).stroke();
          y += 6;
        }
      }

      // ── Summary / Totals Section ──
      if (y > 620) {
        doc.addPage();
        y = 45;
      }

      y += 8;
      const summaryLabelX = 330;
      const summaryValX = 450;
      const summaryValW = 92;

      const drawSummaryRow = (label, valueStr, isBold = false, color = '#333333') => {
        doc
          .fontSize(9.5)
          .font(isBold ? 'Helvetica-Bold' : 'Helvetica')
          .fillColor(color)
          .text(label, summaryLabelX, y, { width: 120, align: 'left' })
          .text(valueStr, summaryValX, y, { width: summaryValW, align: 'right' });
        y += 16;
      };

      const s = invoiceData.summary || {};
      drawSummaryRow('Items Subtotal', `Rs. ${s.itemsSubtotal || 0}`);

      if ((s.deliveryCharge || 0) > 0) {
        drawSummaryRow('Delivery Charge', `Rs. ${s.deliveryCharge}`);
      }
      if ((s.returnCharge || 0) > 0) {
        drawSummaryRow('Return Charge', `Rs. ${s.returnCharge}`);
      }
      if ((s.overtimePenalty || 0) > 0) {
        drawSummaryRow('Waiting / Overtime', `Rs. ${s.overtimePenalty}`);
      }
      if ((s.deliveryTip || 0) > 0) {
        drawSummaryRow('Delivery Tip', `Rs. ${s.deliveryTip}`);
      }
      if ((s.gst || 0) > 0) {
        drawSummaryRow('Item GST', `Rs. ${s.gst}`);
      }
      if ((s.serviceGST || 0) > 0) {
        drawSummaryRow('Service GST', `Rs. ${s.serviceGST}`);
      }
      if ((s.discount || 0) > 0) {
        const discLabel = s.couponCode ? `Discount (${s.couponCode})` : 'Discount';
        drawSummaryRow(discLabel, `- Rs. ${s.discount}`, false, '#15803D');
      }

      doc.moveTo(summaryLabelX, y).lineTo(pageRight, y).strokeColor('#CCCCCC').lineWidth(1).stroke();
      y += 8;

      doc
        .fontSize(11.5)
        .font('Helvetica-Bold')
        .fillColor('#111111')
        .text('Total Paid', summaryLabelX, y, { width: 120, align: 'left' })
        .text(`Rs. ${s.totalPayable || 0}`, summaryValX, y, { width: summaryValW, align: 'right' });

      // ── Footer ──
      doc
        .fontSize(8.5)
        .font('Helvetica')
        .fillColor('#777777')
        .text(
          'Thank you for shopping with FlashFits! This is a computer-generated invoice and does not require a signature.',
          pageLeft,
          765,
          { width: contentWidth, align: 'center' }
        );

      doc.end();
    } catch (error) {
      reject(error);
    }
  });
};
