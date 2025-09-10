

def crop_stereo_edges(frame_left, frame_right, edge_crop_pixels):
    """
    Crop the outer edges of stereo frames to remove monocular zones.
    Removes left edge of left frame and right edge of right frame.
    """
    # Crop left edge from left frame (remove leftmost pixels)
    cropped_left = frame_left[:, edge_crop_pixels :]

    # Crop right edge from right frame (remove rightmost pixels)
    cropped_right = frame_right[:, : -edge_crop_pixels]

    return cropped_left, cropped_right