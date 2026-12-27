'use strict';

// Unwrapped TeX lets the renderer tests exercise each supported delimiter.
const display = [
  String.raw`\boxed{
  R_{\mu\nu}-\frac{1}{2}R\,g_{\mu\nu}+\Lambda g_{\mu\nu}
  =\frac{8\pi G}{c^4}T_{\mu\nu}
}`,
  String.raw`\begin{aligned}
\ddot{\mathbf r} &=
-\frac{\mu}{r^3}\mathbf r
+\frac{3J_2\mu R_\oplus^2}{2r^5}
\begin{bmatrix}
x\left(5\frac{z^2}{r^2}-1\right) \\
y\left(5\frac{z^2}{r^2}-1\right) \\
z\left(5\frac{z^2}{r^2}-3\right)
\end{bmatrix} \\
&\quad+\sum_{j=1}^{N}\mu_j
\left(\frac{\mathbf r_j-\mathbf r}{\lVert\mathbf r_j-\mathbf r\rVert^3}
-\frac{\mathbf r_j}{\lVert\mathbf r_j\rVert^3}\right) \\
&\quad+\mathbf a_{\mathrm{drag}}+\mathbf a_{\mathrm{SRP}} \\
r &= \left\lVert\mathbf r\right\rVert
=\sqrt{x^2+y^2+z^2}
\end{aligned}`,
  String.raw`\boxed{\begin{aligned}
\left\langle q_f,t_f\mid q_i,t_i\right\rangle
&=\int_{q(t_i)=q_i}^{q(t_f)=q_f}
\mathcal{D}q\,\exp\!\left(\frac{i}{\hbar}S[q]\right) \\
S[q] &= \int_{t_i}^{t_f}\left[
\frac{m}{2}\dot q(t)^2-V\!\left(q(t),t\right)
\right]\mathrm{d}t
\end{aligned}}`,
  String.raw`\boxed{\begin{aligned}
\hat{\mathbf x}_{k}^{-} &= f\!\left(\hat{\mathbf x}_{k-1}^{+},\mathbf u_{k-1}\right) \\
P_k^{-} &= F_{k-1}P_{k-1}^{+}F_{k-1}^{\mathsf T}+Q_{k-1} \\
K_k &= P_k^{-}H_k^{\mathsf T}
\left(H_k P_k^{-}H_k^{\mathsf T}+R_k\right)^{-1} \\
\hat{\mathbf x}_k^{+} &= \hat{\mathbf x}_k^{-}
+K_k\left[\mathbf z_k-h\!\left(\hat{\mathbf x}_k^{-}\right)\right] \\
P_k^{+} &=(I-K_kH_k)P_k^{-}(I-K_kH_k)^{\mathsf T}
+K_k R_k K_k^{\mathsf T}
\end{aligned}}`,
  String.raw`\boxed{\begin{aligned}
\zeta(s) &= \sum_{n=1}^{\infty}\frac{1}{n^s}
=\prod_{p\;\mathrm{prime}}\left(1-p^{-s}\right)^{-1} \\
&= \frac{1}{\Gamma(s)}\int_0^\infty
\frac{t^{s-1}}{e^t-1}\,\mathrm{d}t,
\quad \operatorname{Re}(s)>1 \\
\zeta(s) &= 2^s\pi^{s-1}\sin\!\left(\frac{\pi s}{2}\right)
\Gamma(1-s)\zeta(1-s)
\end{aligned}}`
];

const inline = [
  String.raw`e^{i\pi}+1=0`,
  String.raw`\int_{-\infty}^{\infty} e^{-x^2}\,\mathrm{d}x=\sqrt{\pi}`
];

module.exports = {display,inline};
