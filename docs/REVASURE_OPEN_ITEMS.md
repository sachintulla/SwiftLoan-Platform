# Revasure / AryseFin: open items (as of 14 Dec 2026)

What we need from Revasure, what is failing on staging, and what behaves differently from what we expected.
Everything below was seen on staging (`staging-app.revasure.biz`, AryseFin `uat.arysefin.com`, page `http://3.110.17.218:3000`).

## 1. What we need from Revasure

1. **Production details for the new lead API**: base address, basket ID and token, and confirmation that the December field list works there.
2. **An https address for the offer page.** Staging is plain http on an IP address, so it cannot open inside the iPhone app at all, and only inside special Android test builds.
3. **Proper server APIs instead of the web page**:
   - get a customer's offers without a browser having to open the offer page first;
   - send the chosen loan amount (today we reuse a key copied from the page's own script);
   - read where a journey stands (KYC done, bank details given, agreement signed, disbursed).
4. **Status updates sent to our server** (webhook) for each lead: KYC result, approved, rejected, disbursed, with the amount and the lender.
5. **Test data rules for staging**: today only PIN code 411014 works, income of 2,00,000 or more is rejected, and a rejected mobile number is blocked for 30 days. We need a way to reset a number, or a list of test profiles.
6. **A decision on fields we do not collect**: father's name and spouse's name (we send "Not Provided") and work PIN code (we send the home PIN code).
7. **A way to show the journey in our brand**: a white-label theme, or APIs for the steps, so we do not have to cover their page with our own screens.

## 2. Issues we are facing

1. **mPokket and TrueFund: the KYC result never comes back.** After the customer finishes KYC and closes the lender window, the page shows "Please wait" for ever. AryseFin's own record has no result after the KYC link.
   - Transaction `73e77426-5d7f-4ee6-832c-7a0d6c2235d4`, 14 Dec 2026.
   - mPokket: KYC form `4fb75eaa-bbd5-4dae-a191-2ab73462468b`, link issued 4:35 PM.
   - TrueFund: KYC form `2a43023d-d2ff-4448-bf02-94bc83e7c04f`, link issued 4:46 PM.
2. **"Please wait" has no time limit.** If a lender does not answer, the page never times out and offers no retry.
3. **Bajaj Finserv cannot be completed.** Bajaj answers "Journey Offline", but the page still shows a loan-amount screen whose Next button does nothing.
4. **Coming back to a journey**: the summary screen with its Next button shows for a moment before the page moves on by itself. Pressing Next in that moment restarts the KYC step and the page then waits for ever. (We now avoid pressing it, but a customer on the plain page can.)
5. **A request fails with 502** while the offer page loads (seen in the browser console on 14 Dec).
6. **Lender steps open in a new browser tab** (KYC, e-mandate, agreement) and end with "you may close this window". Inside an app there is no tab to close, so we have to imitate it.
7. **Third-party trackers run on the page inside our app**: Microsoft Clarity, Meta Pixel, Google Ads, Bing and one more. Our customers' journey data goes to them. Please switch these off for partner journeys.
8. **Test values in the page's own code** (bank code "HDFC", account "1234567890", "user@upi") are sent in one of its requests. Please confirm these never reach a lender for a real customer.

## 3. Things that work differently from what we expected

1. **Offers are not returned by Create Lead.** It returns only a link. The lenders are asked only when that page is opened, and offers arrive 30 to 75 seconds later.
2. **Two different "no" answers**: 409 means not eligible, 422 with `result: rejected` means the provider declined. We treat both as not eligible.
3. **Each lender behaves differently on the same page**: Chinmay needs a loan amount first; mPokket and TrueFund take the amount by themselves; Bajaj is offline.
4. **Bank details are collected on AryseFin's page**, not the lender's. We show our own form over it and type the values into their page.
5. **No lender decision reaches us today.** We only know what the customer's own page saw.
