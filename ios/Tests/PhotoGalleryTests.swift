import XCTest
import Foundation
@testable import GiverCore

final class PhotoGalleryTests:XCTestCase {
    private let ids=(101...104).map { "00000000-0000-4000-8000-000000000\($0)" }
    func testSelectedIndexAndAdjacentNavigationNeverWrap() throws {
        var selection=try XCTUnwrap(PhotoGallerySelection(ids:ids,index:1))
        XCTAssertEqual(selection.currentID,ids[1])
        XCTAssertTrue(selection.canGoPrevious && selection.canGoNext)
        XCTAssertTrue(selection.move(by:1)); XCTAssertEqual(selection.currentID,ids[2])
        XCTAssertTrue(selection.move(by:1)); XCTAssertEqual(selection.currentID,ids[3])
        XCTAssertFalse(selection.move(by:1)); XCTAssertFalse(selection.canGoNext)
        XCTAssertTrue(selection.move(by:-1)); XCTAssertTrue(selection.move(by:-1)); XCTAssertTrue(selection.move(by:-1))
        XCTAssertEqual(selection.currentID,ids[0]); XCTAssertFalse(selection.move(by:-1)); XCTAssertFalse(selection.canGoPrevious)
        XCTAssertFalse(selection.move(by:3)); XCTAssertEqual(selection.ids,ids)
        XCTAssertNil(PhotoGallerySelection(ids:ids,index:-1)); XCTAssertNil(PhotoGallerySelection(ids:ids,index:4))
        XCTAssertNil(PhotoGallerySelection(ids:[ids[0]],index:0))
        XCTAssertNil(PhotoGallerySelection(ids:[ids[0],ids[0]],index:0))
        XCTAssertNil(PhotoGallerySelection(ids:[ids[0],"invalid"],index:0))
    }
    func testReviewAndVisibilityFailClosedForPhotoArrays() throws {
        func post(status:String,hidden:Bool=false,removed:Bool=false) throws -> Post {
            let json:[String:Any]=["id":ids[0],"body":"fixture","author":["id":"owner","handle":"owner","displayName":"Owner"],
                "likeCount":0,"replyCount":0,"mediaReviewStatus":status,"hidden":hidden,"removed":removed,"photoIds":ids]
            return try JSONDecoder().decode(Post.self,from:JSONSerialization.data(withJSONObject:json))
        }
        XCTAssertEqual(try post(status:"approved").permittedPhotoIDs(viewerID:"other"),ids)
        for held in ["pending","rejected"] {
            XCTAssertNil(try post(status:held).permittedPhotoIDs(viewerID:"other"))
            XCTAssertEqual(try post(status:held).permittedPhotoIDs(viewerID:"owner"),ids)
        }
        XCTAssertNil(try post(status:"future-state").permittedPhotoIDs(viewerID:"owner"))
        XCTAssertNil(try post(status:"approved",hidden:true).permittedPhotoIDs(viewerID:"owner"))
        XCTAssertNil(try post(status:"approved",removed:true).permittedPhotoIDs(viewerID:"owner"))
        func quote(status:String,hidden:Bool=false,removed:Bool=false,unavailable:Bool=false) throws -> QuotedPost {
            let json:[String:Any]=["id":ids[0],"body":"fixture","authorHandle":"owner","authorName":"Owner",
                "mediaReviewStatus":status,"hidden":hidden,"removed":removed,"unavailable":unavailable,"photoIds":ids]
            return try JSONDecoder().decode(QuotedPost.self,from:JSONSerialization.data(withJSONObject:json))
        }
        XCTAssertEqual(try quote(status:"approved").permittedPhotoIDs(viewerHandle:"other"),ids)
        XCTAssertNil(try quote(status:"pending").permittedPhotoIDs(viewerHandle:"other"))
        XCTAssertEqual(try quote(status:"pending").permittedPhotoIDs(viewerHandle:"owner"),ids)
        XCTAssertNil(try quote(status:"approved",hidden:true).permittedPhotoIDs(viewerHandle:"owner"))
        XCTAssertNil(try quote(status:"approved",removed:true).permittedPhotoIDs(viewerHandle:"owner"))
        XCTAssertNil(try quote(status:"approved",unavailable:true).permittedPhotoIDs(viewerHandle:"owner"))
    }
}
