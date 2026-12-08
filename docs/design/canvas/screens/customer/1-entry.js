(function (FF) {
  const { k: K, i: I, x: X } = FF;
  const S = (d) => FF.screen({ group: 'Entry', ...d });
  const logo = (w) => `<img src="${FF.assets.logo}" width="${w}" alt="FlashFits">`;

  S({ id: 'splash', title: 'Splash', bare: true, src: ['components/common/SplashScreen.tsx'], purpose: 'Launch screen.', xmas: ['Hanger tree, falling flakes and a gift line under the wordmark'],
    notes: ['The app plays a frame sequence (assets/splashScreenAssests). A seasonal splash would need new frames.'],
    render: () => `<div class="col center" style="height:100%;min-height:var(--phh);position:relative;background:var(--surface);gap:14px">${FF.xmas() ? `<div style="color:var(--brand);position:absolute;inset:0">${FF.art.flakes().replace('class="flakes"', 'class="flakes" style="color:var(--brand-2)"')}</div>${FF.art.hangerTree(150)}` : ''}${logo(210)}<div class="xs xb up">Just minutes, just fashion</div><div class="xs up muted">${FF.pick('Try &amp; Buy', 'Merry Try-mas')}</div></div>` });

  S({ id: 'onboarding', title: 'Onboarding', src: ['app/(auth)/onboarding.tsx', 'components/auth/OnboardingSwiper.tsx'], purpose: 'Four slides: Style Delivered, Try Before You Buy, Keep What Fits, Instant Returns.', xmas: ['First slide art becomes the gift rider'],
    render: () => `<div class="col center tc p16" style="height:100%;gap:16px">${FF.xmas() ? FF.art.giftRider(230) : K.img(300, { w: 260, r: 24, icon: 'hanger', s: 90 })}<div class="h1">Style, Delivered.</div><div class="muted">${FF.pick('Fashion from stores near you, at your door in minutes.', 'Christmas gifts from stores near you, at your door in minutes.')}</div><div class="row g6"><span class="chip on" style="width:26px;height:8px;padding:0"></span><span class="chip" style="width:8px;height:8px;padding:0"></span><span class="chip" style="width:8px;height:8px;padding:0"></span><span class="chip" style="width:8px;height:8px;padding:0"></span></div></div>`
    });

  const social = () => `<div class="col g8">${K.btn('Continue with Apple', { v: 'sec' })}${K.btn('Continue with Google', { v: 'sec' })}</div><div class="tc xs muted up mt12 mb8">or continue with email</div>`;
  const authTop = () => `<div class="row between pad" style="justify-content:flex-end;min-height:28px"><span class="sm b" data-go="home">Skip ›</span></div>${FF.xmas() ? FF.art.garland() : ''}<div class="tc mt12 mb16" style="position:relative">${logo(180)}${FF.xmas() ? `<span style="position:absolute;left:50%;margin-left:-36px;top:-14px;transform:rotate(-12deg)">${X('santaHat', 30)}</span>` : ''}</div>`;

  S({ id: 'login', title: 'Sign in', src: ['app/(auth)/index.tsx', 'components/auth/PhoneLogin.tsx'], purpose: 'Apple, Google or email sign-in; guests can skip.', xmas: ['Lights across the top, Santa hat on the logo hook'],
    render: () => `${authTop()}<div class="pad"><div class="card col g10 p16"><div class="seg" style="margin:0"><span class="on">Sign In</span><span data-go="signup">Create Account</span></div><div class="center">${K.tag('30-MIN TRY AT HOME', 'brandx', 'flash')}</div>${social()}${K.field('Email Address')}${K.field('Password')}<div class="sm b acc" style="text-align:right">Forgot Password?</div>${K.btn('Sign In', { go: 'otp' })}</div></div>` });

  S({ id: 'signup', title: 'Create account', src: ['components/auth/PhoneLogin.tsx'], purpose: 'Registration with optional referral code and terms.',
    render: () => `${authTop()}<div class="pad mb16"><div class="card col g10 p16"><div class="seg" style="margin:0"><span data-go="login">Sign In</span><span class="on">Create Account</span></div>${social()}${K.field('Full Name')}${K.field('Email Address')}${K.field('Password')}${K.field('Referral Code (Optional)')}<div class="row g8 xs t2"><span class="round" style="width:18px;height:18px;border-radius:5px">${I('check', 12)}</span>I agree to the Terms and Privacy Policy</div>${K.btn('Create Account', { go: 'otp' })}</div></div>` });

  S({ id: 'otp', title: 'OTP verification', src: ['app/(auth)/otpVerification.tsx', 'components/auth/OtpInput.tsx'], purpose: 'Verify the code. Security screen: deliberately undecorated.', xmas: ['No decoration on purpose; only token colours change'],
    render: () => `${K.appbar('Verify')}<div class="p16 col g16 tc"><div class="h2 mt24">Enter the 6-digit code</div><div class="muted sm">Sent to a•••@example.com</div><div class="otp">${['4', '8', '2', '', '', ''].map((d) => `<span style="width:40px">${d}</span>`).join('')}</div>${K.btn('Verify', { go: 'home' })}<div class="sm muted">Resend code in 0:24</div></div>` });
})(window.FF);
