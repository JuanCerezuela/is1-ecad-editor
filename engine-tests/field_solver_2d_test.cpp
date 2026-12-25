/*
 * iS1 ECAD Editor: tests of the 2D field solver (common/transline_calculations/field_solver_2d.cpp,
 * patches/kicad/0014-is1-impedance-field-solver.patch) against published reference values;
 * scripts/is1-ecad/engine-tests/field-solver.test.ts builds and runs it.
 *
 * Copyright (C) 2026 Solution.ONE GmbH. GPL-3.0-or-later.
 *
 * The references, each computed here from its published formula:
 *   exact     conformal mapping, exact for strips of no thickness: stripline (Cohn 1954),
 *             edge-coupled stripline (Cohn 1955); a homogeneous medium (eps_eff = eps_r)
 *   H-J       Hammerstad & Jensen 1980, microstrip (0.01 % for Z0 in air, 0.2 % for eps_eff;
 *             the thickness correction about 1 %)
 *   Wheeler   Wheeler 1978, stripline with thickness (0.5 % for w'/(b-t) < 10)
 *   K-J       Kirschning & Jansen 1984, edge-coupled microstrip, static (within 1 %)
 *   Ghione    Ghione & Naldi 1984 / Wen 1969, coplanar waveguide on a finite substrate and
 *             grounded coplanar waveguide (conformal mapping with partial capacitances, ~1-2 %)
 *   Cohn-asym asymmetric stripline as the parallel capacitances of two symmetric striplines
 *             (an approximation, close to the centre only)
 *   IPC-2141A the closed forms of IPC-2141A (empirical, a few per cent within their range):
 *             shown with a wide tolerance
 *   loss      Wheeler's incremental inductance rule applied to the H-J and Wheeler formulas
 *             (smooth copper), and the dielectric loss of a homogeneous line (exact)
 *
 *   g++ -O2 -std=c++20 -I<kicad/common> field_solver_2d_test.cpp <kicad/common>/transline_calculations/field_solver_2d.cpp
 *
 * Prints the comparison table (Markdown) and exits with 1 when a case is outside its tolerance.
 */

#include <transline_calculations/field_solver_2d.h>

#include <chrono>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <functional>
#include <string>
#include <vector>

namespace
{
const double PI = M_PI;
const double ETA0 = 376.730313668;
const double C0 = 299792458.0;
const double MU0 = 1.25663706212e-6;

double ellipK( double k )
{
    double a = 1.0, b = std::sqrt( 1.0 - k * k );

    for( int i = 0; i < 60; ++i )
    {
        const double an = 0.5 * ( a + b );
        b = std::sqrt( a * b );
        a = an;
    }

    return PI / ( 2.0 * a );
}

/// K(k) / K(k')
double kRatio( double k )
{
    return ellipK( k ) / ellipK( std::sqrt( 1.0 - k * k ) );
}

// ---------------------------------------------------------------- reference formulas

/// Stripline, strip of no thickness centred between planes b apart (exact).
double striplineExact( double w, double b, double er )
{
    const double k = 1.0 / std::cosh( PI * w / ( 2.0 * b ) );
    return ETA0 / ( 4.0 * std::sqrt( er ) ) * kRatio( k );
}

/// Edge-coupled stripline of no thickness (exact): odd and even mode impedances.
void coupledStriplineExact( double w, double s, double b, double er, double& zo, double& ze )
{
    const double ke = std::tanh( PI * w / ( 2.0 * b ) ) * std::tanh( PI * ( w + s ) / ( 2.0 * b ) );
    const double ko = std::tanh( PI * w / ( 2.0 * b ) ) / std::tanh( PI * ( w + s ) / ( 2.0 * b ) );
    ze = ETA0 / ( 4.0 * std::sqrt( er ) ) / kRatio( ke );
    zo = ETA0 / ( 4.0 * std::sqrt( er ) ) / kRatio( ko );
}

double hjZair( double u )
{
    const double f = 6.0 + ( 2.0 * PI - 6.0 ) * std::exp( -std::pow( 30.666 / u, 0.7528 ) );
    return ETA0 / ( 2.0 * PI ) * std::log( f / u + std::sqrt( 1.0 + 4.0 / ( u * u ) ) );
}

double hjEeff( double u, double er )
{
    const double a = 1.0 + std::log( ( std::pow( u, 4 ) + std::pow( u / 52.0, 2 ) ) / ( std::pow( u, 4 ) + 0.432 ) ) / 49.0
                     + std::log( 1.0 + std::pow( u / 18.1, 3 ) ) / 18.7;
    const double b = 0.564 * std::pow( ( er - 0.9 ) / ( er + 3.0 ), 0.053 );
    return ( er + 1.0 ) / 2.0 + ( er - 1.0 ) / 2.0 * std::pow( 1.0 + 10.0 / u, -a * b );
}

/// Microstrip, Hammerstad-Jensen with the thickness correction: Z0 and eps_eff.
void microstripHJ( double w, double h, double t, double er, double& z, double& ee )
{
    const double u = w / h;
    double       u1 = u, ur = u;

    if( t > 0.0 )
    {
        const double tn = t / h;
        const double coth = 1.0 / std::tanh( std::sqrt( 6.517 * u ) );
        const double du1 = tn / PI * std::log( 1.0 + 4.0 * M_E / ( tn * coth * coth ) );
        const double dur = 0.5 * ( 1.0 + 1.0 / std::cosh( std::sqrt( er - 1.0 ) ) ) * du1;
        u1 = u + du1;
        ur = u + dur;
    }

    ee = hjEeff( ur, er ) * std::pow( hjZair( u1 ) / hjZair( ur ), 2 );
    z = hjZair( ur ) / std::sqrt( hjEeff( ur, er ) );
}

/// Stripline with thickness, Wheeler 1978 (b: plane spacing).
double striplineWheeler( double w, double b, double t, double er )
{
    const double m = 6.0 / ( 3.0 + 2.0 * t / ( b - t ) );
    const double dw = t / PI
                      * ( 1.0 - 0.5 * std::log( std::pow( t / ( 2.0 * b - t ), 2 )
                                                + std::pow( ( 1.0 / ( 4.0 * PI ) ) / ( w / t + 1.1 ), m ) ) );
    const double wp = w + dw;
    const double a = 4.0 / PI * ( b - t ) / wp;
    const double bb = 8.0 / PI * ( b - t ) / wp;
    return 30.0 / std::sqrt( er ) * std::log( 1.0 + a * ( bb + std::sqrt( bb * bb + 6.27 ) ) );
}

/// Edge-coupled microstrip, Kirschning & Jansen, static, strips of no thickness, no cover.
void coupledMicrostripKJ( double w, double s, double h, double er, double& zo, double& ze )
{
    const double u = w / h, g = s / h;
    const double eeSingle = hjEeff( u, er );
    const double zSingle = hjZair( u ) / std::sqrt( eeSingle );

    // even-mode filling factor
    const double v = u * ( 20.0 + g * g ) / ( 10.0 + g * g ) + g * std::exp( -g );
    const double v3 = v * v * v, v4 = v3 * v;
    const double ae = 1.0 + std::log( ( v4 + v * v / 2704.0 ) / ( v4 + 0.432 ) ) / 49.0 + std::log( 1.0 + v3 / 5929.741 ) / 18.7;
    const double be = 0.564 * std::pow( ( er - 0.9 ) / ( er + 3.0 ), 0.053 );
    const double eee = 0.5 * ( er + 1.0 ) + 0.5 * ( er - 1.0 ) * std::pow( 1.0 + 10.0 / v, -ae * be );

    // odd-mode filling factor
    const double bo = 0.747 * er / ( 0.15 + er );
    const double co = bo - ( bo - 0.207 ) * std::exp( -0.414 * u );
    const double dodd = 0.593 + 0.694 * std::exp( -0.562 * u );
    const double qo = std::exp( -co * std::pow( g, dodd ) );
    const double ao = 0.7287 * ( eeSingle - 0.5 * ( er + 1.0 ) ) * ( 1.0 - std::exp( -0.179 * u ) );
    const double eeo = ( 0.5 * ( er + 1.0 ) + ao - eeSingle ) * qo + eeSingle;

    const double q1 = 0.8695 * std::pow( u, 0.194 );
    const double q2 = 1.0 + 0.7519 * g + 0.189 * std::pow( g, 2.31 );
    const double q3 = 0.1975 + std::pow( 16.6 + std::pow( 8.4 / g, 6.0 ), -0.387 )
                      + std::log( std::pow( g, 10.0 ) / ( 1.0 + std::pow( g / 3.4, 10.0 ) ) ) / 241.0;
    const double q4 = 2.0 * q1 / ( q2 * ( std::exp( -g ) * std::pow( u, q3 ) + ( 2.0 - std::exp( -g ) ) * std::pow( u, -q3 ) ) );
    ze = zSingle * std::sqrt( eeSingle / eee ) / ( 1.0 - std::sqrt( eeSingle ) * q4 * zSingle / ETA0 );

    const double q5 = 1.794 + 1.14 * std::log( 1.0 + 0.638 / ( g + 0.517 * std::pow( g, 2.43 ) ) );
    const double q6 = 0.2305 + std::log( std::pow( g, 10.0 ) / ( 1.0 + std::pow( g / 5.8, 10.0 ) ) ) / 281.3
                      + std::log( 1.0 + 0.598 * std::pow( g, 1.154 ) ) / 5.1;
    const double q7 = ( 10.0 + 190.0 * g * g ) / ( 1.0 + 82.3 * g * g * g );
    const double q8 = std::exp( -6.5 - 0.95 * std::log( g ) - std::pow( g / 0.15, 5.0 ) );
    const double q9 = std::log( q7 ) * ( q8 + 1.0 / 16.5 );
    const double q10 = ( q2 * q4 - q5 * std::exp( std::log( u ) * q6 * std::pow( u, -q9 ) ) ) / q2;
    zo = zSingle * std::sqrt( eeSingle / eeo ) / ( 1.0 - std::sqrt( eeSingle ) * q10 * zSingle / ETA0 );
}

/// Coplanar waveguide without a ground plane on a substrate of thickness h (strip s, slots w).
void cpwGhione( double s, double w, double h, double er, double& z, double& ee )
{
    const double k0 = s / ( s + 2.0 * w );
    const double k1 = std::sinh( PI * s / ( 4.0 * h ) ) / std::sinh( PI * ( s + 2.0 * w ) / ( 4.0 * h ) );
    ee = 1.0 + ( er - 1.0 ) / 2.0 * kRatio( k1 ) / kRatio( k0 );
    z = 30.0 * PI / std::sqrt( ee ) / kRatio( k0 );
}

/// Grounded coplanar waveguide (strip s, slots w, substrate h over the ground plane).
void cpwgGhione( double s, double w, double h, double er, double& z, double& ee )
{
    const double k = s / ( s + 2.0 * w );
    const double k3 = std::tanh( PI * s / ( 4.0 * h ) ) / std::tanh( PI * ( s + 2.0 * w ) / ( 4.0 * h ) );
    const double q = kRatio( k3 ) / kRatio( k );
    ee = ( 1.0 + er * q ) / ( 1.0 + q );
    z = 60.0 * PI / std::sqrt( ee ) / ( kRatio( k ) + kRatio( k3 ) );
}

double ipcMicrostrip( double w, double h, double t, double er )
{
    return 87.0 / std::sqrt( er + 1.41 ) * std::log( 5.98 * h / ( 0.8 * w + t ) );
}

double ipcStripline( double w, double b, double t, double er )
{
    return 60.0 / std::sqrt( er ) * std::log( 4.0 * b / ( 0.67 * PI * ( 0.8 * w + t ) ) );
}

/// Wheeler's incremental inductance rule on a closed-form Z0 in air: the conductor loss in dB/m.
/// aZair(d): Z0 in air with every conductor surface receded by d.
double incrementalLoss( const std::function<double( double )>& aZair, double aZ0, double f )
{
    const double d = 1e-9;
    const double dz = ( aZair( d ) - aZair( -d ) ) / ( 2.0 * d );
    const double rs = std::sqrt( PI * f * MU0 / 5.8e7 );
    const double r = rs / MU0 * dz / C0;
    return 8.685889638 * r / ( 2.0 * aZ0 );
}

// ---------------------------------------------------------------- cross-sections

FS2D_CROSS_SECTION microstrip( double w, double h, double t, double er, double tand = 0.0 )
{
    FS2D_CROSS_SECTION cs;
    cs.Layers = { { h, er, tand } };
    cs.BottomPlane = true;
    cs.TopPlane = false;
    cs.TraceY = h;
    cs.TraceThickness = t;
    cs.TraceWidth = w;
    return cs;
}

/// Stripline between planes b apart; the strip's bottom at aBelow over the bottom plane.
FS2D_CROSS_SECTION stripline( double w, double b, double t, double er, double aBelow = -1.0, double tand = 0.0 )
{
    if( aBelow < 0.0 )
        aBelow = ( b - t ) / 2.0;

    FS2D_CROSS_SECTION cs;
    cs.Layers = { { aBelow, er, tand } };

    if( t > 0.0 )
        cs.Layers.push_back( { t, er, tand } );

    cs.Layers.push_back( { b - t - aBelow, er, tand } );
    cs.BottomPlane = true;
    cs.TopPlane = true;
    cs.TraceY = aBelow;
    cs.TraceThickness = t;
    cs.TraceWidth = w;
    return cs;
}

struct ROW
{
    std::string Group, Case, Quantity, Source;
    double      Ref, Got, Tol;   // tolerance in per cent
    bool        Informational;
};

std::vector<ROW> g_rows;

void check( const std::string& aGroup, const std::string& aCase, const std::string& aQty, const std::string& aSource,
            double aRef, double aGot, double aTolPct, bool aInfo = false )
{
    g_rows.push_back( { aGroup, aCase, aQty, aSource, aRef, aGot, aTolPct, aInfo } );
}

std::string fmt( const char* aFmt, ... ) __attribute__( ( format( printf, 1, 2 ) ) );

std::string fmt( const char* aFmt, ... )
{
    char    buf[256];
    va_list ap;
    va_start( ap, aFmt );
    vsnprintf( buf, sizeof buf, aFmt, ap );
    va_end( ap );
    return buf;
}

} // namespace


int main()
{
    const FIELD_SOLVER_2D solver( 1 );
    const auto            start = std::chrono::steady_clock::now();

    // ------------------------------------------------ stripline, exact (t = 0)
    for( double wb : { 0.1, 0.5, 1.0, 2.0 } )
    {
        const double b = 0.5e-3, er = 4.0;
        const FS2D_RESULT r = solver.Analyse( stripline( wb * b, b, 0.0, er ), false );
        check( "Stripline", fmt( "w/b = %.1f, t = 0, er 4.0", wb ), "Z0", "exact (Cohn)", striplineExact( wb * b, b, er ), r.Z0, 0.5 );
    }

    // ------------------------------------------------ stripline with thickness, Wheeler
    for( double wb : { 0.2, 0.5, 1.0 } )
    {
        for( double tb : { 0.05, 0.1 } )
        {
            const double b = 0.5e-3, er = 4.0, t = tb * b;
            const FS2D_RESULT r = solver.Analyse( stripline( wb * b, b, t, er ), false );
            check( "Stripline", fmt( "w/b = %.1f, t/b = %.2f, er 4.0", wb, tb ), "Z0", "Wheeler 1978",
                   striplineWheeler( wb * b, b, t, er ), r.Z0, 1.0 );
        }
    }

    // ------------------------------------------------ asymmetric stripline
    for( double frac : { 0.25, 0.35, 0.42 } )
    {
        const double b = 0.6e-3, er = 4.2, w = 0.15e-3;
        const double h1 = frac * b;                    // strip of no thickness at h1 over the bottom plane
        const double z1 = striplineExact( w, 2.0 * h1, er );
        const double z2 = striplineExact( w, 2.0 * ( b - h1 ), er );
        const double ref = 2.0 / ( 1.0 / z1 + 1.0 / z2 );
        const FS2D_RESULT r = solver.Analyse( stripline( w, b, 0.0, er, h1 ), false );
        // The halves model ignores how the field shifts towards the nearer plane: good near the
        // centre only, so the strongly offset case is shown for information.
        check( "Asymmetric stripline", fmt( "h1/b = %.2f, w = 0.15 mm, er 4.2", frac ), "Z0", "Cohn-asym (approx.)", ref, r.Z0,
               frac < 0.3 ? 5.0 : 2.0, frac < 0.3 );
    }

    // ------------------------------------------------ edge-coupled stripline, exact (t = 0)
    for( double sb : { 0.1, 0.3, 1.0 } )
    {
        const double b = 1.0e-3, w = 0.3e-3, er = 3.5;
        double       zo, ze;
        coupledStriplineExact( w, sb * b, b, er, zo, ze );
        FS2D_CROSS_SECTION cs = stripline( w, b, 0.0, er );
        cs.Differential = true;
        cs.Gap = sb * b;
        const FS2D_RESULT r = solver.Analyse( cs, false );
        check( "Edge-coupled stripline", fmt( "w/b = 0.3, s/b = %.1f, t = 0", sb ), "Zdiff", "exact (Cohn)", 2.0 * zo, r.ZDiff, 0.5 );
        check( "Edge-coupled stripline", fmt( "w/b = 0.3, s/b = %.1f, t = 0", sb ), "Zeven", "exact (Cohn)", ze, r.ZEven, 0.5 );
    }

    // ------------------------------------------------ microstrip, Hammerstad-Jensen
    for( double er : { 2.2, 4.3, 10.2 } )
    {
        for( double u : { 0.2, 1.0, 5.0 } )
        {
            const double h = 0.2e-3;
            double       z, ee;
            microstripHJ( u * h, h, 0.0, er, z, ee );
            const FS2D_RESULT r = solver.Analyse( microstrip( u * h, h, 0.0, er ), false );
            check( "Microstrip", fmt( "w/h = %.1f, t = 0, er %.1f", u, er ), "Z0", "H-J", z, r.Z0, 1.0 );
            check( "Microstrip", fmt( "w/h = %.1f, t = 0, er %.1f", u, er ), "eps_eff", "H-J", ee, r.EpsEff, 1.0 );
        }
    }

    for( double u : { 0.5, 2.0 } )
    {
        for( double tn : { 0.05, 0.175 } )
        {
            const double h = 0.2e-3, er = 4.3;
            double       z, ee;
            microstripHJ( u * h, h, tn * h, er, z, ee );
            const FS2D_RESULT r = solver.Analyse( microstrip( u * h, h, tn * h, er ), false );
            check( "Microstrip", fmt( "w/h = %.1f, t/h = %.3f, er 4.3", u, tn ), "Z0", "H-J (thickness)", z, r.Z0, 1.5 );
        }
    }

    // ------------------------------------------------ edge-coupled microstrip, Kirschning-Jansen
    for( double g : { 0.2, 0.5, 1.0, 2.0 } )
    {
        const double h = 0.2e-3, u = 0.75, er = 4.3;
        double       zo, ze;
        coupledMicrostripKJ( u * h, g * h, h, er, zo, ze );
        FS2D_CROSS_SECTION cs = microstrip( u * h, h, 0.0, er );
        cs.Differential = true;
        cs.Gap = g * h;
        const FS2D_RESULT r = solver.Analyse( cs, false );
        check( "Edge-coupled microstrip", fmt( "w/h = 0.75, s/h = %.1f, t = 0, er 4.3", g ), "Zdiff", "K-J", 2.0 * zo, r.ZDiff, 1.5 );
        check( "Edge-coupled microstrip", fmt( "w/h = 0.75, s/h = %.1f, t = 0, er 4.3", g ), "Zeven", "K-J", ze, r.ZEven, 1.5 );
    }

    // ------------------------------------------------ coplanar
    for( double ratio : { 1.0, 2.0, 4.0 } )
    {
        const double s = 0.3e-3, w = s / ratio, h = 0.5e-3, er = 9.8;
        double       z, ee;
        cpwGhione( s, w, h, er, z, ee );
        FS2D_CROSS_SECTION cs = microstrip( s, h, 0.0, er );
        cs.BottomPlane = false;
        cs.CoplanarGap = w;
        const FS2D_RESULT r = solver.Analyse( cs, false );
        check( "Coplanar (no ground plane)", fmt( "s = 0.3 mm, slot %.3f mm, h 0.5 mm, er 9.8", w * 1e3 ), "Z0", "Ghione", z, r.Z0, 1.5 );
    }

    for( double ratio : { 2.0, 4.0 } )
    {
        const double s = 0.3e-3, w = s / ratio, h = 0.2e-3, er = 4.4;
        double       z, ee;
        cpwgGhione( s, w, h, er, z, ee );
        FS2D_CROSS_SECTION cs = microstrip( s, h, 0.0, er );
        cs.CoplanarGap = w;
        const FS2D_RESULT r = solver.Analyse( cs, false );
        check( "Coplanar with ground", fmt( "s = 0.3 mm, slot %.3f mm, h 0.2 mm, er 4.4", w * 1e3 ), "Z0", "Ghione", z, r.Z0, 2.0 );
    }

    // ------------------------------------------------ homogeneous medium (exact eps_eff = eps_r)
    {
        // An embedded microstrip under a very thick cover of the substrate's material.
        FS2D_CROSS_SECTION cs = microstrip( 0.2e-3, 0.15e-3, 35e-6, 3.7 );
        cs.Layers.push_back( { 35e-6, 3.7, 0.0 } );
        cs.Layers.push_back( { 20e-3, 3.7, 0.0 } );
        const FS2D_RESULT r = solver.Analyse( cs, false );
        check( "Embedded microstrip", "cover of the substrate's material, 20 mm", "eps_eff", "exact (homogeneous)", 3.7, r.EpsEff, 0.5 );
    }

    // ------------------------------------------------ IPC-2141A (empirical; informational)
    {
        const double h = 0.2e-3, t = 35e-6, er = 4.3;

        for( double u : { 1.0, 1.8 } )
        {
            const FS2D_RESULT r = solver.Analyse( microstrip( u * h, h, t, er ), false );
            check( "IPC-2141A", fmt( "microstrip w/h = %.1f, t 35 um, er 4.3", u ), "Z0", "IPC-2141A", ipcMicrostrip( u * h, h, t, er ),
                   r.Z0, 8.0, true );
        }

        for( double wb : { 0.15, 0.3 } )
        {
            const double b = 0.5e-3, tt = 17.5e-6;
            const FS2D_RESULT r = solver.Analyse( stripline( wb * ( b - tt ), b, tt, er ), false );
            check( "IPC-2141A", fmt( "stripline w/(b-t) = %.2f, t 17.5 um, er 4.3", wb ), "Z0", "IPC-2141A",
                   ipcStripline( wb * ( b - tt ), b, tt, er ), r.Z0, 8.0, true );
        }

        {
            const double w = 0.2e-3, s = 0.2e-3;
            FS2D_CROSS_SECTION cs = microstrip( w, h, t, er );
            cs.Differential = true;
            cs.Gap = s;
            const FS2D_RESULT r = solver.Analyse( cs, false );
            const double      ref = 2.0 * ipcMicrostrip( w, h, t, er ) * ( 1.0 - 0.48 * std::exp( -0.96 * s / h ) );
            check( "IPC-2141A", "edge-coupled microstrip w = s = h, t 35 um", "Zdiff", "IPC-2141A", ref, r.ZDiff, 8.0, true );
        }

        {
            const double b = 0.5e-3, tt = 17.5e-6, w = 0.1e-3, s = 0.15e-3;
            FS2D_CROSS_SECTION cs = stripline( w, b, tt, er );
            cs.Differential = true;
            cs.Gap = s;
            const FS2D_RESULT r = solver.Analyse( cs, false );
            const double      ref = 2.0 * ipcStripline( w, b, tt, er ) * ( 1.0 - 0.347 * std::exp( -2.9 * s / b ) );
            check( "IPC-2141A", "edge-coupled stripline w 0.1, s 0.15, b 0.5 mm", "Zdiff", "IPC-2141A", ref, r.ZDiff, 8.0, true );
        }
    }

    // ------------------------------------------------ losses
    {
        const double h = 0.2e-3, w = 0.36e-3, t = 35e-6, er = 4.3, f = 1e9;
        FS2D_CROSS_SECTION cs = microstrip( w, h, t, er, 0.02 );
        cs.Frequency = f;
        const FS2D_RESULT r = solver.Analyse( cs, true );
        double            z, ee;
        microstripHJ( w, h, t, er, z, ee );
        const double ref = incrementalLoss(
                [&]( double d )
                {
                    double za, ea;
                    microstripHJ( w - 2 * d, h + 2 * d, t - 2 * d, 1.0, za, ea );
                    return za;
                },
                z, f );
        check( "Loss", "microstrip 50 ohm, 1 GHz, smooth copper", "conductor dB/m", "H-J + incremental inductance", ref,
               r.LossConductor, 3.0 );
    }

    {
        const double b = 0.5e-3, w = 0.15e-3, t = 17.5e-6, er = 4.0, f = 2e9;
        FS2D_CROSS_SECTION cs = stripline( w, b, t, er, -1.0, 0.015 );
        cs.Frequency = f;
        const FS2D_RESULT r = solver.Analyse( cs, true );
        const double      z = striplineWheeler( w, b, t, er );
        const double      ref = incrementalLoss(
                [&]( double d )
                {
                    return striplineWheeler( w - 2 * d, b + 2 * d, t - 2 * d, 1.0 );
                },
                z, f );
        check( "Loss", "stripline, 2 GHz, smooth copper", "conductor dB/m", "Wheeler + incremental inductance", ref, r.LossConductor, 3.0 );
        check( "Loss", "stripline, 2 GHz, tan d 0.015", "dielectric dB/m", "exact (homogeneous)",
               8.685889638 * PI * f * std::sqrt( er ) * 0.015 / C0, r.LossDielectric, 0.1 );
    }

    // ------------------------------------------------ synthesis
    {
        // 50 ohm on a 0.2 mm FR-4 microstrip: H-J's width (by bisection) against the solver's.
        const double h = 0.2e-3, t = 35e-6, er = 4.3;
        double       lo = 0.05e-3, hi = 2e-3;

        for( int i = 0; i < 100; ++i )
        {
            const double mid = 0.5 * ( lo + hi );
            double       z, ee;
            microstripHJ( mid, h, t, er, z, ee );
            ( z > 50.0 ? lo : hi ) = mid;
        }

        FS2D_CROSS_SECTION cs = microstrip( 0.0, h, t, er );
        FS2D_RESULT        r;
        const bool         ok = solver.SynthesizeWidth( cs, 50.0, &r );
        check( "Synthesis", "50 ohm microstrip, h 0.2 mm, t 35 um, er 4.3", "width (um)", "H-J", 0.5 * ( lo + hi ) * 1e6,
               ok ? cs.TraceWidth * 1e6 : 0.0, 1.5 );
        check( "Synthesis", "the same, analysed again", "Z0", "target", 50.0, ok ? r.Z0 : 0.0, 0.1 );
    }

    {
        // 90 ohm differential stripline: the exact (t = 0) pair at the synthesized width.
        const double b = 0.4e-3, er = 3.8, s = 0.15e-3;
        FS2D_CROSS_SECTION cs = stripline( 0.0, b, 0.0, er );
        cs.Differential = true;
        cs.Gap = s;
        FS2D_RESULT r;
        const bool  ok = solver.SynthesizeWidth( cs, 90.0, &r );
        double      zo = 0, ze = 0;

        if( ok )
            coupledStriplineExact( cs.TraceWidth, s, b, er, zo, ze );

        check( "Synthesis", "90 ohm differential stripline, s 0.15 mm, b 0.4 mm", "Zdiff at the width", "exact (Cohn)", 90.0,
               2.0 * zo, 0.5 );
    }

    {
        // Gap of a 100 ohm edge-coupled microstrip with solder mask, analysed again.
        FS2D_CROSS_SECTION cs = microstrip( 0.15e-3, 0.18e-3, 35e-6, 4.1 );
        cs.Differential = true;
        cs.Gap = 0.15e-3;
        cs.MaskThickness = 20e-6;
        cs.MaskEpsilonR = 3.6;
        FS2D_RESULT r;
        const bool  ok = solver.SynthesizeGap( cs, 100.0, &r );
        check( "Synthesis", "100 ohm masked microstrip pair, gap for w 0.15 mm", "Zdiff", "target", 100.0, ok ? r.ZDiff : 0.0, 0.1 );
    }

    // ------------------------------------------------ solder mask: lowers Z0, more mask lowers it more
    {
        FS2D_CROSS_SECTION cs = microstrip( 0.34e-3, 0.2e-3, 35e-6, 4.3 );
        const double       z0 = solver.Analyse( cs, false ).Z0;
        cs.MaskThickness = 15e-6;
        cs.MaskEpsilonR = 3.8;
        const double z15 = solver.Analyse( cs, false ).Z0;
        cs.MaskThickness = 40e-6;
        const double z40 = solver.Analyse( cs, false ).Z0;
        const bool   order = z40 < z15 && z15 < z0 && z0 - z40 < 0.1 * z0;
        check( "Solder mask", fmt( "Z0 %.2f / %.2f / %.2f ohm (none, 15, 40 um)", z0, z15, z40 ), "monotonic", "physics", 1.0,
               order ? 1.0 : 0.0, 0.0 );
    }

    const double seconds = std::chrono::duration<double>( std::chrono::steady_clock::now() - start ).count();

    // ------------------------------------------------ the table
    int failures = 0;
    std::printf( "| Group | Case | Quantity | Reference | Ref. value | Field solver | Deviation | Tolerance | |\n" );
    std::printf( "|---|---|---|---|---:|---:|---:|---:|---|\n" );

    for( const ROW& row : g_rows )
    {
        const double dev = row.Ref != 0.0 ? 100.0 * ( row.Got - row.Ref ) / row.Ref : 0.0;
        const bool   pass = std::isfinite( row.Got ) && std::abs( dev ) <= row.Tol + 1e-9;

        if( !pass && !row.Informational )
            ++failures;

        std::printf( "| %s | %s | %s | %s | %.3f | %.3f | %+.2f %% | %s%.1f %% | %s |\n", row.Group.c_str(), row.Case.c_str(),
                     row.Quantity.c_str(), row.Source.c_str(), row.Ref, row.Got, dev, row.Informational ? "(info) " : "",
                     row.Tol, pass ? "ok" : ( row.Informational ? "info" : "FAIL" ) );
    }

    std::printf( "\n%zu cases, %d outside tolerance, %.1f s\n", g_rows.size(), failures, seconds );
    return failures == 0 ? 0 : 1;
}
