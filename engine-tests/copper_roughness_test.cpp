// iS1 ECAD Editor: the copper roughness models of the conductor loss
// (common/transline_calculations/copper_roughness.{h,cpp}, patches/kicad/0018-is1-copper-roughness.patch)
// against published values. Built and run by copper-roughness.test.ts; prints a Markdown table, exit 1 on
// a failure.
//
// References:
//  [HJ]  E. Hammerstad, O. Jensen, "Accurate Models for Microstrip Computer-Aided Design", IEEE MTT-S 1980:
//        K = 1 + 2/pi atan(1.4 (Rq/delta)^2), at most 2.
//  [SH]  Y. Shlepnev, C. Nwachukwu, "Roughness Characterization for Interconnect Analysis" (Isola /
//        Simberian, 2011): the modified form with a roughness factor RF, K <= RF; profilometer values
//        Rq = 2.6 um, RF = 1.85 (TWS foil) and Rq = 0.68 um (low-profile LP3).
//  [CB]  B. Simonovich, "Practical Method for Modeling Conductor Surface Roughness Using The Cannonball
//        Stack Principle" (application note AP8203): Huray's model with 14 spheres on a square tile,
//        H_RMS = Rz / (2 sqrt 3), r = H_RMS / (2 (1 + sqrt 2)), A_flat = (6 r)^2,
//        K = 1 + 84 pi (r^2 / A_flat) / (1 + delta/r + delta^2/(2 r^2)); worked example: an RT foil with
//        Rz = 3.175 um (drum side) and 4.443 um (matte side after micro-etch).
//  [BR]  E. Bracken, "A Causal Huray Model for Surface Roughness", DesignCon 2012: the general form
//        K = 1 + 3/2 sum f_i / (1 + delta/a_i + delta^2/(2 a_i^2)) with f_i the spheres' surface per flat area
//        (the cannonball case: 1 + (7 pi / 3) / (...)).
//  Skin depth of copper (sigma = 5.8e7 S/m): 2.09 um at 1 GHz, 0.661 um at 10 GHz (any textbook).

#include <transline_calculations/copper_roughness.h>

#include <cmath>
#include <cstdio>
#include <string>

static int s_failures = 0;
static int s_cases = 0;

static void check( const char* aGroup, const std::string& aCase, const char* aRef, double aExpected, double aActual,
                   double aTolPercent )
{
    const double dev = aExpected != 0.0 ? ( aActual - aExpected ) / aExpected * 100.0 : aActual * 100.0;
    const bool   ok = std::fabs( dev ) <= aTolPercent;
    ++s_cases;

    if( !ok )
        ++s_failures;

    std::printf( "| %s | %s | %s | %.6g | %.6g | %+.3f %% | %.2f %% | %s |\n", aGroup, aCase.c_str(), aRef, aExpected,
                 aActual, dev, aTolPercent, ok ? "ok" : "FAIL" );
}

int main()
{
    using namespace COPPER_ROUGHNESS;
    const double PI = 3.14159265358979323846;
    const double SIGMA = 5.8e7;
    const double um = 1e-6;

    std::printf( "| Group | Case | Reference | Expected | Actual | Deviation | Tolerance | |\n" );
    std::printf( "|---|---|---|---:|---:|---:|---:|---|\n" );

    // Skin depth
    check( "Skin depth", "copper, 1 GHz (um)", "textbook 2.09", 2.09, SkinDepth( 1e9, SIGMA ) / um, 0.1 );
    check( "Skin depth", "copper, 10 GHz (um)", "textbook 0.661", 0.661, SkinDepth( 10e9, SIGMA ) / um, 0.1 );

    // Hammerstad-Jensen [HJ]
    check( "Hammerstad-Jensen", "delta = Rq", "[HJ] 1 + 2/pi atan 1.4 = 1.6051", 1.0 + 2.0 / PI * std::atan( 1.4 ),
           HammerstadFactor( 1e-6, 1e-6 ), 0.01 );
    check( "Hammerstad-Jensen", "smooth limit (Rq << delta)", "[HJ] 1", 1.0, HammerstadFactor( 0.01 * um, 2.09 * um ), 0.01 );
    check( "Hammerstad-Jensen", "rough limit (Rq >> delta)", "[HJ] 2", 2.0, HammerstadFactor( 50 * um, 0.1 * um ), 0.1 );
    check( "Hammerstad-Jensen", "Rq 1 um, 1 GHz", "[HJ] 1.1976", 1.1976,
           HammerstadFactor( 1 * um, SkinDepth( 1e9, SIGMA ) ), 0.05 );
    check( "Hammerstad-Jensen", "TWS foil Rq 2.6 um, RF 1.85, rough limit", "[SH] 1.85", 1.85,
           HammerstadFactor( 2.6 * um, 0.01 * um, 1.85 ), 0.1 );
    check( "Hammerstad-Jensen", "TWS foil Rq 2.6 um, RF 1.85, 1 GHz", "[SH] 1 + 0.85 * 2/pi atan(1.4 (2.6/2.09)^2)",
           1.0 + 0.85 * 2.0 / PI * std::atan( 1.4 * std::pow( 2.6 / 2.0898, 2 ) ),
           HammerstadFactor( 2.6 * um, SkinDepth( 1e9, SIGMA ), 1.85 ), 0.05 );
    check( "Hammerstad-Jensen", "standard ED preset = TWS Rq 2.6 um", "[SH] 2.6 um", 2.6, FindFoil( "std" )->Rq / um, 0.01 );
    check( "Hammerstad-Jensen", "VLP preset = LP3 Rq 0.68 um", "[SH] 0.68 um", 0.68, FindFoil( "vlp" )->Rq / um, 0.01 );

    // Huray, cannonball [CB], [BR]
    const double rDrum = CannonballRadius( 3.175 * um );
    const double rMatte = CannonballRadius( 4.443 * um );
    check( "Huray cannonball", "RT drum Rz 3.175 um: H_RMS (um)", "[CB] 3.175 / (2 sqrt 3) = 0.9166", 0.9166,
           3.175 / ( 2.0 * std::sqrt( 3.0 ) ), 0.05 );
    check( "Huray cannonball", "RT drum Rz 3.175 um: r (um)", "[CB] 0.9166 / 4.828 = 0.1898", 0.1898, rDrum / um, 0.1 );
    check( "Huray cannonball", "RT matte Rz 4.443 um: r (um)", "[CB] 1.2826 / 4.828 = 0.2657", 0.2657, rMatte / um, 0.1 );
    check( "Huray cannonball", "high-frequency limit", "[BR] 1 + 7 pi / 3 = 8.3304", 1.0 + 7.0 * PI / 3.0,
           CannonballFactor( 3.175 * um, 1e-12 ), 0.01 );
    check( "Huray cannonball", "general form, 14 spheres on (6r)^2", "[CB] = [BR] with f = 14 pi / 9", 1.0 + 84.0 * PI / 36.0 / ( 1.0 + 0.5 + 0.125 ),
           HurayFactor( 1.0, 14.0 * PI / 9.0, 0.5 ), 0.01 );

    for( double ghz : { 1.0, 5.0, 10.0, 20.0, 40.0 } )
    {
        const double d = SkinDepth( ghz * 1e9, SIGMA );
        const double q = d / rDrum;
        const double expected = 1.0 + 84.0 * PI * ( rDrum * rDrum / ( 36.0 * rDrum * rDrum ) ) / ( 1.0 + q + q * q / 2.0 );
        char         name[64];
        std::snprintf( name, sizeof( name ), "RT drum Rz 3.175 um at %g GHz", ghz );
        check( "Huray cannonball", name, "[CB] eq. 5", expected, CannonballFactor( 3.175 * um, d ), 0.01 );
    }

    // [CB]: at 10 GHz the drum side's factor (with delta = 0.661 um): 1.695
    check( "Huray cannonball", "RT drum, 10 GHz", "[CB] 1 + 7.330 / 10.544 = 1.695", 1.695,
           CannonballFactor( 3.175 * um, SkinDepth( 10e9, SIGMA ) ), 0.1 );

    // Presets and models: smoother foils lose less; smooth copper has K = 1.
    const double d10 = SkinDepth( 10e9, SIGMA );
    double       last = 1e9;
    bool         monotonic = true;

    for( const char* id : { "std", "rtf", "vlp", "hvlp" } )
    {
        const double k = Factor( ROUGHNESS_MODEL::HURAY, FindFoil( id ), 10e9, SIGMA );
        monotonic = monotonic && k < last && k > 1.0;
        last = k;
        std::printf( "| Presets | %s at 10 GHz | Huray %.3f, Hammerstad-Jensen %.3f | | | | | |\n", FindFoil( id )->Name.c_str(), k,
                     Factor( ROUGHNESS_MODEL::HAMMERSTAD, FindFoil( id ), 10e9, SIGMA ) );
    }

    check( "Presets", "STD > RTF > VLP > HVLP > 1 (Huray, 10 GHz)", "physics", 1.0, monotonic ? 1.0 : 0.0, 0.0 );
    check( "Presets", "smooth foil", "K = 1", 1.0, Factor( ROUGHNESS_MODEL::HURAY, FindFoil( "smooth" ), 10e9, SIGMA ), 0.0 );
    check( "Presets", "smooth model", "K = 1", 1.0, Factor( ROUGHNESS_MODEL::SMOOTH, FindFoil( "std" ), 10e9, SIGMA ), 0.0 );
    check( "Presets", "model ids", "hammerstad, huray", 1.0,
           ModelFromId( "huray" ) == ROUGHNESS_MODEL::HURAY && ModelFromId( "hammerstad" ) == ROUGHNESS_MODEL::HAMMERSTAD
                           && ModelFromId( "" ) == ROUGHNESS_MODEL::SMOOTH && ModelId( ROUGHNESS_MODEL::HURAY ) == "huray"
                   ? 1.0
                   : 0.0,
           0.0 );
    (void) d10;

    std::printf( "\n%d cases, %d failed\n", s_cases, s_failures );
    return s_failures ? 1 : 0;
}
