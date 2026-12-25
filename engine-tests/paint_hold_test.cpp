// The painting held back while a board opens (patches/kicad/0030-is1-board-painted-once-when-opened.patch): the patch's own
// class, functions and check in DoRePaint() (hold.inc, functions.inc, check.inc, taken out by paint-hold.test.ts) in a canvas
// that only counts. It shows that every way out ends the hold with one painting; not how KiCad paints.
#include <cstdio>
#include <cstdlib>
#include <optional>
#include <stdexcept>
#include <type_traits>

struct wxTrackable { wxTrackable** m_ref = nullptr; ~wxTrackable() { if( m_ref ) *m_ref = nullptr; } };

template <class T> class wxWeakRef
{
    static_assert( std::is_base_of_v<wxTrackable, T> );    // as wxWidgets': T must be complete here
    wxTrackable* m_tracked = nullptr;
public:
    wxWeakRef( T* aT ) : m_tracked( aT ) { if( aT ) static_cast<wxTrackable*>( aT )->m_ref = &m_tracked; }
    ~wxWeakRef() { if( m_tracked ) m_tracked->m_ref = nullptr; }
    operator T*() const { return static_cast<T*>( m_tracked ); }
    T* operator->() const { return static_cast<T*>( m_tracked ); }
};

enum { PAINT_HELD };
struct VIEW { int dirty = 0; void MarkDirty() { dirty++; } };

class EDA_DRAW_PANEL_GAL : public wxTrackable
{
public:
    class PAINT_HOLD;
    int  painted = 0, idle = 0;
    bool fail = false, breaks = false;
    VIEW view;

    bool DoRePaint()
    {
#include "check.inc"
        if( breaks )
            throw std::runtime_error( "GL" );
        if( fail )
            return false;
        painted++;
        return true;
    }
    void Refresh() { if( !DoRePaint() ) RequestRefresh(); }
    void RequestRefresh() { idle++; }

protected:
    void tracePaintState( int ) {}
    VIEW* m_view = &view;
    int   m_paintHolds = 0;
    bool  m_paintWanted = false;
};

#include "hold.inc"
#include "functions.inc"

using PANEL = EDA_DRAW_PANEL_GAL;
#define CHECK( c ) do { if( !( c ) ) { printf( "FAIL line %d: %s\n", __LINE__, #c ); exit( 1 ); } } while( 0 )

// As OpenProjectFiles: taken after the file is read, given back at the end
static bool open( PANEL& aPanel, int aHow )
{
    std::optional<PANEL::PAINT_HOLD> hold;

    if( aHow == 0 )
        return false;                           // not readable, or cancelled

    hold.emplace( &aPanel );
    aPanel.Refresh();
    aPanel.Refresh();
    CHECK( aPanel.painted == 0 && aPanel.idle == 0 );

    if( aHow == 1 )
        throw std::runtime_error( "on the way" );

    if( aHow == 2 )
        return false;

    hold.reset();
    CHECK( aPanel.painted == 1 );
    return true;
}

int main()
{
    { PANEL p; CHECK( !open( p, 0 ) ); CHECK( p.painted == 0 ); p.Refresh(); CHECK( p.painted == 1 ); }
    { PANEL p; try { open( p, 1 ); CHECK( false ); } catch( const std::runtime_error& ) {} CHECK( p.painted == 1 ); p.Refresh(); CHECK( p.painted == 2 ); }
    { PANEL p; CHECK( !open( p, 2 ) ); CHECK( p.painted == 1 ); }
    { PANEL p; CHECK( open( p, 3 ) ); CHECK( p.painted == 1 && p.view.dirty == 1 ); p.Refresh(); CHECK( p.painted == 2 ); }
    // Nobody asked: nothing is painted
    { PANEL p; { PANEL::PAINT_HOLD h( &p ); } CHECK( p.painted == 0 ); }
    // The canvas can't paint now, or breaks: asked again on idle, and nothing leaves the destructor
    { PANEL p; p.fail = true; open( p, 2 ); CHECK( p.painted == 0 && p.idle == 1 ); }
    { PANEL p; p.breaks = true; open( p, 2 ); CHECK( p.idle == 1 ); p.breaks = false; p.Refresh(); CHECK( p.painted == 1 ); }
    // The canvas goes first; no canvas
    { auto* p = new PANEL; std::optional<PANEL::PAINT_HOLD> h; h.emplace( p ); p->Refresh(); delete p; h.reset(); }
    { PANEL::PAINT_HOLD h( nullptr ); }
    // One within the other: the outer one paints
    { PANEL p; { PANEL::PAINT_HOLD a( &p ); p.Refresh(); CHECK( p.painted == 0 ); } CHECK( p.painted == 1 ); }
    printf( "OK\n" );
    return 0;
}
